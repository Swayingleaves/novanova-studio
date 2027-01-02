package com.novanovastudio.entity;

import com.alibaba.fastjson2.annotation.JSONField;
import com.novanovastudio.common.CreditAmountWriter;
import java.math.BigDecimal;

import java.time.OffsetDateTime;
import lombok.Data;

/**
 * @title        PersistenceRecords.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  业务持久化记录实体集合
 * @createTime   2026-06-24 10:56:00
 */
public final class PersistenceRecords {

    /**
     * 禁止实例化
     */
    private PersistenceRecords() {
    }

    /**
     * 画布、素材、生成记录通用JSON快照记录
     */
    @Data
    public static class SnapshotRecord {

        /** 主键ID */
        private String id;

        /** 用户ID */
        private Long userId;

        /** 记录类型 */
        private String type;

        /** 标题 */
        private String title;

        /** 记录数据JSON */
        private String data;

        /** 状态 */
        private Integer status;

        /** 乐观锁修订版本号（画布项目使用） */
        private Long revision;

        /** 创建时间 */
        private OffsetDateTime createdAt;

        /** 更新时间 */
        private OffsetDateTime updatedAt;
    }

    /**
     * 图片、视频生成记录实体
     */
    @Data
    public static class GenerationLogRecord extends SnapshotRecord {

        /** 生成任务状态：idle、running、success、failed */
        private String generationStatus;

        /** 最近一次生成任务完成时间 */
        private OffsetDateTime generationCompletedAt;

        /** 用户最近查看记录时间 */
        private OffsetDateTime generationViewedAt;
    }

    /**
     * 媒体文件元数据记录
     */
    @Data
    public static class MediaFileRecord {
        /** 实际上传使用的对象存储配置。 */
        private String objectStorageConfigId;

        /** 媒体存储键 */
        private String storageKey;

        /** 用户ID */
        private Long userId;

        /** 媒体类型 */
        private String kind;

        /** 来源URL */
        private String sourceUrl;

        /** 对象存储服务商 */
        private String objectStorageProvider;

        /** 对象存储访问URL */
        private String objectStorageUrl;

        /** 对象存储对象键 */
        private String objectStorageKey;

        /** 存储桶 */
        private String bucket;

        /** 地域 */
        private String region;

        /** MIME类型 */
        private String mimeType;

        /** 文件字节数 */
        private Long bytes;

        /** 宽度 */
        private Integer width;

        /** 高度 */
        private Integer height;

        /** 时长毫秒数 */
        private Integer durationMs;

        /** 扩展元数据JSON */
        private String metadata;

        /** 状态 */
        private Integer status;

        /** 创建时间 */
        private OffsetDateTime createdAt;

        /** 更新时间 */
        private OffsetDateTime updatedAt;
    }

    /**
     * 用户AI渠道记录
     */
    @Data
    public static class UserAiChannelRecord {

        /** 资源所属团队，零表示平台。 */
        private Long teamId;

        /** 主键ID */
        private Long id;

        /** 用户ID */
        private Long userId;

        /** 前端渠道ID */
        private String channelId;

        /** 渠道名称 */
        private String name;

        /** 基础URL */
        private String baseUrl;

        /** 加密后的API Key */
        private String apiKeyEncrypted;

        /** 接口调用格式 */
        private String apiFormat;

        /** 模型列表JSON */
        private String models;

        /** 模型分组映射JSON */
        private String modelGroups;

        /** 官方渠道每 1 元人民币换算积分数，默认 10 */
        private BigDecimal creditsPerYuan;

        /** 官方渠道价格加价倍率，默认 1.0 */
        private BigDecimal priceMultiplier;

        /** 官方渠道积分换算取整方式：ceil、round、none */
        private String priceRoundingMode;

        /** 官方渠道积分换算保留小数位数（0..6） */
        private Integer priceRoundingScale;

        /** 是否开启官方目录远程自动同步 */
        private Boolean autoSyncEnabled;

        /** 官方目录自动同步探测间隔（分钟） */
        private Integer syncIntervalMinutes;

        /** 已应用的官方目录版本号 */
        private String catalogVersion;

        /** 检测到但尚未应用的远程新目录版本号 */
        private String pendingCatalogVersion;

        /** 最近一次成功拉取的官方目录 JSON 快照 */
        private String catalogSnapshot;

        /** 最近一次成功同步或探测时间 */
        private OffsetDateTime lastSyncedAt;

        /** 最近一次同步状态：idle、success、failed */
        private String lastSyncStatus;

        /** Evolink 渠道是否按上游返回的 usage.cost.cny 执行多退少补结算，默认关闭 */
        private Boolean evolinkCostSettlementEnabled;

        /** 最近一次同步失败错误信息 */
        private String lastSyncError;

        /** 排序值 */
        private Integer sortOrder;

        /** 状态 */
        private Integer status;

        /** 创建时间 */
        private OffsetDateTime createdAt;

        /** 更新时间 */
        private OffsetDateTime updatedAt;
    }

    /**
     * 用户AI模型配置记录
     */
    @Data
    public static class UserAiModelConfigRecord {

        /** 资源所属团队，零表示平台。 */
        private Long teamId;

        /** 主键ID */
        private Long id;

        /** 用户ID */
        private Long userId;

        /** 模型配置ID */
        private String modelConfigId;

        /** 所属渠道ID */
        private String channelId;

        /** 模型名称 */
        private String modelName;

        /** 模型类型 */
        private String modelType;

        /** 模型能力列表JSON */
        private String capabilities;

        /** 是否为默认模型 */
        private Boolean defaultModel;

        /** 是否开启，关闭后不出现在用户的模型下拉选择中 */
        private Boolean enabled;

        /** 排序值 */
        private Integer sortOrder;

        /** 当前计费单位对应的积分单价 */
        @JSONField(serializeUsing = CreditAmountWriter.class)
        private BigDecimal creditCost;

        /** 积分计费单位：generation按次，second按视频秒数 */
        private String creditUnit;

        /** 是否开启思考模式 */
        private Boolean thinkingEnabled;

        /** 思考强度 */
        private String reasoningEffort;

        /** 模型同时执行请求数量 */
        private Integer requestConcurrency;

        /** 图像模型是否将size比例按分辨率转换为像素尺寸，默认关闭。 */
        private Boolean convertImageSizeToPixels;

        /** Evolink图片模型是否将quality直接作为分辨率档位传递且不发送resolution，默认关闭。 */
        private Boolean evolinkQualityAsResolution;

        /** 图像模型的比例与分辨率档位的像素尺寸映射JSON，空值使用默认表。 */
        private String imageSizeMappings;

        /** 模型JSON POST请求的自定义请求体参数JSON */
        private String customBodyParameters;

        /** 视频模型模式与分辨率分档计费配置JSON */
        private String videoBillingConfiguration;

        /** 图片模型按1K、2K、4K分辨率配置的积分单价表JSON */
        private String imageBillingConfiguration;

        /** 文本模型按Token计费及故事知识库切批容量配置JSON */
        private String textBillingConfiguration;

        /** 音频模型多维计费配置JSON（按次/按秒/按Token/按万字符及最低预扣） */
        private String audioBillingConfiguration;

        /** 模型展示名称，为空或与真实模型名相同时展示真实模型名，仅影响展示不影响调用 */
        private String displayName;

        /** 模型展示图标标识，为空时按模型名或渠道自动匹配，仅影响展示不影响调用 */
        private String modelIcon;

        /** 模型说明，展示在生成页模型选择列表中，为空时不展示 */
        private String description;

        /** 是否启用自定义模型调用，独立于渠道格式，仅图片/视频模型支持 */
        private Boolean isCustomModel;

        /** 自定义模型配置JSON，按图片能力或视频模式分组的请求/响应模板集合 */
        private String customModelConfig;

        /** 是否跟随官方中转站远程更新（存量模型默认关闭） */
        private Boolean followOfficialSync;

        /** 官方同步状态：synced、unavailable、removed、manual */
        private String officialSyncStatus;

        /** 最近一次跟随官方同步时间 */
        private OffsetDateTime officialSyncedAt;

        /** 创建时间 */
        private OffsetDateTime createdAt;

        /** 更新时间 */
        private OffsetDateTime updatedAt;
    }

    /**
     * 用户对象存储配置记录
     */
    @Data
    public static class UserObjectStorageRecord {

        /** 资源所属团队，零表示平台。 */
        private Long teamId;

        /** 主键ID */
        private Long id;

        /** 用户ID */
        private Long userId;

        /** 前端对象存储配置ID */
        private String storageId;

        /** 对象存储名称 */
        private String name;

        /** 对象存储供应商 */
        private String provider;

        /** 加密后的访问密钥 */
        private String accessKeyEncrypted;

        /** 加密后的SecretKey */
        private String secretKeyEncrypted;

        /** 存储桶 */
        private String bucket;

        /** 地域 */
        private String region;

        /** 服务Endpoint */
        private String endpoint;

        /** 上传目录 */
        private String directory;

        /** 公开访问基础URL */
        private String publicBaseUrl;

        /** 是否默认对象存储 */
        private Boolean defaultStorage;

        /** 最后测试时间 */
        private String lastTestedAt;

        /** 状态 */
        private Integer status;

        /** 创建时间 */
        private OffsetDateTime createdAt;

        /** 更新时间 */
        private OffsetDateTime updatedAt;
    }

}
