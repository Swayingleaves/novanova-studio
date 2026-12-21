package com.novanovastudio.dto;

import java.util.List;

/**
 * 剧本与小说原文导入接口数据结构。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-09-26 00:00
 */
public final class ScriptSourceDtos {
    /** 禁止实例化。 */
    private ScriptSourceDtos() { }

    /** 上传结果。 */
    public record UploadResult(String projectId, String documentId, String taskId, String importMode) {
        /** 兼容不含 importMode 的调用。 */
        public UploadResult(String projectId, String documentId, String taskId) {
            this(projectId, documentId, taskId, "adapt");
        }
    }

    /** 导入进度。 */
    public record ImportStatus(String projectId, String documentId, String taskId, String status, String stage,
                               int processedSections, int totalSections, String errorMessage, String warning,
                               String fileName, String textEncoding, long revision, Long confirmedRevision,
                               String importMode, String directImportStatus) {
        /** 兼容不含直导状态字段的既有构造调用。 */
        public ImportStatus(String projectId, String documentId, String taskId, String status, String stage,
                            int processedSections, int totalSections, String errorMessage, String warning,
                            String fileName, String textEncoding, long revision, Long confirmedRevision) {
            this(projectId, documentId, taskId, status, stage, processedSections, totalSections, errorMessage,
                    warning, fileName, textEncoding, revision, confirmedRevision, "adapt", "none");
        }
    }

    /** 原文结构段。 */
    public record Section(String id, String parentId, String sectionType, String title, int startOffset,
                          int endOffset, int sortOrder, boolean needsReview) { }

    /** 原文目录。 */
    public record SourceTree(String documentId, String sourceType, String fileName, long revision, Long confirmedRevision,
                             String warning, List<Section> sections) { }

    /** 原文结构段正文。 */
    public record SectionDetail(Section section, String content, long revision) { }

    /** 项目标识请求。 */
    public record ProjectRequest(String projectId) { }

    /** 失败重试请求，可在编码不匹配时重新指定TXT编码。 */
    public record RetryRequest(String projectId, String encoding) { }

    /** 结构段查询请求。 */
    public record SectionRequest(String projectId, String sectionId) { }

    /** 修改标题请求。 */
    public record RenameRequest(String projectId, String sectionId, long expectedRevision, String title) { }

    /** 按段落边界拆分请求。 */
    public record SplitRequest(String projectId, String sectionId, long expectedRevision, int splitOffset, String title) { }

    /** 合并相邻同级结构段请求。 */
    public record MergeRequest(String projectId, String firstSectionId, String secondSectionId, long expectedRevision) { }

    /** 确认当前结构修订请求。 */
    public record ConfirmStructureRequest(String projectId, long expectedRevision) { }

    /** 校对完成后的修订号。 */
    public record MutationResult(long revision) { }

    /** AI识别章节请求。 */
    public record DetectChaptersRequest(String projectId, long expectedRevision, String model) { }

    /** AI识别章节响应。 */
    public record DetectChaptersResult(long revision, Long confirmedRevision, int chapterCount, String warning,
                                       TokenUsageSummary tokenUsage) {
        /** 兼容不包含 Token 消耗明细的旧构造调用。 */
        public DetectChaptersResult(long revision, Long confirmedRevision, int chapterCount, String warning) {
            this(revision, confirmedRevision, chapterCount, warning, null);
        }
    }

    /** 模型返回的小说章节候选行序号列表。 */
    public record DetectedChapters(List<Integer> candidateIds) { }

    /** AI 识别章节报价响应（免费报价，包含预估 Token 与积分消耗区间）。 */
    public record DetectChaptersQuote(long revision, int candidateCount, String model,
                                      TextBillingConfiguration billingConfiguration,
                                      TokenCostEstimate costEstimate) { }
}
