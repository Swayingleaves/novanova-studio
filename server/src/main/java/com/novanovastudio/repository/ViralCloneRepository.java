package com.novanovastudio.repository;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.dto.ViralCloneDtos.AnalysisSummary;
import com.novanovastudio.dto.ViralCloneDtos.CloneInput;
import com.novanovastudio.dto.ViralCloneDtos.DeletePersona;
import com.novanovastudio.dto.ViralCloneDtos.Persona;
import com.novanovastudio.dto.ViralCloneDtos.PersonaProfile;
import com.novanovastudio.dto.ViralCloneDtos.ResultData;
import com.novanovastudio.dto.ViralCloneDtos.ShotScriptData;
import com.novanovastudio.dto.ViralCloneDtos.Tool;
import com.novanovastudio.dto.ViralCloneDtos.ToolSettings;
import io.r2dbc.spi.Row;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 爆款复刻工具配置、角色档案、主任务与分镜明细仓储。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-17 16:25:00
 */
@Repository
@RequiredArgsConstructor
public class ViralCloneRepository {

    private static final DateTimeFormatter TIME_FORMATTER = DateTimeFormatter.ISO_OFFSET_DATE_TIME;

    private final DatabaseClient database;

    /** 主任务持久化行记录。 */
    public record JobRow(
            String id,
            long teamId,
            long userId,
            String storageIdSnapshot,
            UUID requestId,
            String toolKey,
            String status,
            boolean pauseAtCheckpoints,
            String audioStrategy,
            CloneInput inputs,
            String analysisTaskId,
            int anchorShotIndex,
            int analysisAttempt,
            List<String> analysisTaskIds,
            int compositionVersion,
            JSONObject compositionSpec,
            UUID blueprintId,
            UUID batchId,
            UUID templateId,
            JSONObject internalPromptSnapshot,
            String templateTitle,
            AnalysisSummary analysisSummary,
            ResultData resultData,
            int progress,
            String errorMessage,
            String createdAt,
            String updatedAt
    ) {
        /** 兼容未传复刻模板字段的既有构造调用。 */
        public JobRow(String id, long teamId, long userId, String storageIdSnapshot, UUID requestId,
                      String toolKey, String status, boolean pauseAtCheckpoints, String audioStrategy,
                      CloneInput inputs, String analysisTaskId, int anchorShotIndex, int analysisAttempt,
                      List<String> analysisTaskIds, int compositionVersion, JSONObject compositionSpec,
                      UUID blueprintId, UUID batchId, AnalysisSummary analysisSummary,
                      ResultData resultData, int progress, String errorMessage,
                      String createdAt, String updatedAt) {
            this(id, teamId, userId, storageIdSnapshot, requestId, toolKey, status, pauseAtCheckpoints,
                    audioStrategy, inputs, analysisTaskId, anchorShotIndex, analysisAttempt, analysisTaskIds,
                    compositionVersion, compositionSpec, blueprintId, batchId, null, new JSONObject(), null,
                    analysisSummary, resultData, progress, errorMessage, createdAt, updatedAt);
        }

        /** 兼容未传蓝图/批次标识的既有构造调用。 */
        public JobRow(String id, long teamId, long userId, String storageIdSnapshot, UUID requestId,
                      String toolKey, String status, boolean pauseAtCheckpoints, String audioStrategy,
                      CloneInput inputs, String analysisTaskId, int anchorShotIndex, int analysisAttempt,
                      List<String> analysisTaskIds, int compositionVersion, JSONObject compositionSpec,
                      AnalysisSummary analysisSummary, ResultData resultData, int progress,
                      String errorMessage, String createdAt, String updatedAt) {
            this(id, teamId, userId, storageIdSnapshot, requestId, toolKey, status, pauseAtCheckpoints,
                    audioStrategy, inputs, analysisTaskId, anchorShotIndex, analysisAttempt, analysisTaskIds,
                    compositionVersion, compositionSpec, null, null, null, new JSONObject(), null,
                    analysisSummary, resultData, progress, errorMessage, createdAt, updatedAt);
        }

        /** 兼容未传 V2 Phase A 扩展字段的既有构造调用。 */
        public JobRow(String id, long teamId, long userId, String storageIdSnapshot, UUID requestId,
                      String toolKey, String status, boolean pauseAtCheckpoints, String audioStrategy,
                      CloneInput inputs, String analysisTaskId, AnalysisSummary analysisSummary,
                      ResultData resultData, int progress, String errorMessage,
                      String createdAt, String updatedAt) {
            this(id, teamId, userId, storageIdSnapshot, requestId, toolKey, status, pauseAtCheckpoints,
                    audioStrategy, inputs, analysisTaskId, 1, 0, List.of(), 1, new JSONObject(),
                    null, null, null, new JSONObject(), null,
                    analysisSummary, resultData, progress, errorMessage, createdAt, updatedAt);
        }
    }

    /** 分镜持久化行记录。 */
    public record ShotRow(
            String jobId,
            int shotIndex,
            int startMs,
            int endMs,
            int durationSeconds,
            String sourceFrameKey,
            String sourceClipKey,
            String contactSheetKey,
            JSONObject overlayData,
            ShotScriptData scriptData,
            String frameTaskId,
            String frameStorageKey,
            int frameAttempt,
            String videoTaskId,
            String videoStorageKey,
            String videoMode,
            int videoAttempt,
            String status,
            String errorMessage
    ) {
        /** 兼容未传网格图和包装数据的既有构造调用。 */
        public ShotRow(String jobId, int shotIndex, int startMs, int endMs, int durationSeconds,
                       String sourceFrameKey, String sourceClipKey, ShotScriptData scriptData,
                       String frameTaskId, String frameStorageKey, int frameAttempt,
                       String videoTaskId, String videoStorageKey, String videoMode, int videoAttempt,
                       String status, String errorMessage) {
            this(jobId, shotIndex, startMs, endMs, durationSeconds, sourceFrameKey, sourceClipKey,
                    null, new JSONObject(), scriptData, frameTaskId, frameStorageKey, frameAttempt,
                    videoTaskId, videoStorageKey, videoMode, videoAttempt, status, errorMessage);
        }
    }

    /** 任务分页统计结果。 */
    public record JobCounts(long total, long active, long waiting) {}

    /** 列表页任务摘要行。 */
    public record JobSummaryRow(
            String id,
            String toolKey,
            String status,
            int progress,
            boolean pauseAtCheckpoints,
            String audioStrategy,
            CloneInput inputs,
            ResultData resultData,
            int shotCount,
            int completedShots,
            String errorMessage,
            String createdAt,
            String updatedAt,
            UUID templateId,
            String templateTitle
    ) {
        /** 兼容未传来源模板字段的既有构造调用。 */
        public JobSummaryRow(String id, String toolKey, String status, int progress,
                             boolean pauseAtCheckpoints, String audioStrategy,
                             CloneInput inputs, ResultData resultData,
                             int shotCount, int completedShots, String errorMessage,
                             String createdAt, String updatedAt) {
            this(id, toolKey, status, progress, pauseAtCheckpoints, audioStrategy,
                    inputs, resultData, shotCount, completedShots, errorMessage,
                    createdAt, updatedAt, null, null);
        }
    }

    /**
     * 读取指定爆款复刻模式配置。
     *
     * @param key String 模式标识
     * @return Mono<Tool> 配置与版本
     */
    public Mono<Tool> tool(String key) {
        return database.sql("SELECT version, settings::text AS settings FROM viral_clone_tools WHERE tool_key = :key")
                .bind("key", key)
                .map((row, metadata) -> new Tool(
                        key,
                        row.get("version", Long.class),
                        JSON.parseObject(row.get("settings", String.class), ToolSettings.class)))
                .one();
    }

    /**
     * 按乐观锁版本号发布模式配置。
     *
     * @param tool Tool 新配置
     * @return Mono<Long> 发布后的新版本号，版本冲突返回空
     */
    public Mono<Long> publish(Tool tool) {
        return database.sql("""
                UPDATE viral_clone_tools
                SET version = version + 1, settings = CAST(:settings AS jsonb), updated_at = now()
                WHERE tool_key = :key AND version = :version
                RETURNING version
                """)
                .bind("key", tool.toolKey())
                .bind("settings", JSON.toJSONString(tool.settings()))
                .bind("version", tool.version())
                .map((row, metadata) -> row.get("version", Long.class))
                .one();
    }

    /**
     * 查询当前空间内用户的爆款复刻角色档案列表。
     *
     * @param teamId long 团队标识
     * @param userId long 用户标识
     * @return Flux<Persona> 角色列表
     */
    public Flux<Persona> personas(long teamId, long userId) {
        return database.sql("""
                SELECT persona_id, version, profile::text AS profile
                FROM viral_clone_personas
                WHERE team_id = :team AND user_id = :owner
                ORDER BY updated_at DESC, persona_id DESC
                """)
                .bind("team", teamId)
                .bind("owner", userId)
                .map((row, metadata) -> new Persona(
                        row.get("persona_id", UUID.class),
                        row.get("version", Long.class),
                        JSON.parseObject(row.get("profile", String.class), PersonaProfile.class)))
                .all();
    }

    /**
     * 新建或按乐观锁更新爆款复刻角色档案。
     *
     * @param teamId  long 团队标识
     * @param userId  long 用户标识
     * @param persona Persona 角色档案
     * @return Mono<Persona> 保存结果，版本冲突返回空
     */
    public Mono<Persona> savePersona(long teamId, long userId, Persona persona) {
        var query = database.sql(persona.version() == 0 ? """
                INSERT INTO viral_clone_personas(persona_id, team_id, user_id, profile)
                VALUES(:id, :team, :owner, CAST(:profile AS jsonb))
                RETURNING version
                """ : """
                UPDATE viral_clone_personas
                SET profile = CAST(:profile AS jsonb), version = version + 1, updated_at = now()
                WHERE persona_id = :id AND team_id = :team AND user_id = :owner AND version = :version
                RETURNING version
                """);
        if (persona.version() > 0) {
            query = query.bind("version", persona.version());
        }
        return query.bind("id", persona.personaId())
                .bind("team", teamId)
                .bind("owner", userId)
                .bind("profile", JSON.toJSONString(persona.profile()))
                .map((row, metadata) -> new Persona(persona.personaId(), row.get("version", Long.class), persona.profile()))
                .one();
    }

    /**
     * 删除指定版本的爆款复刻角色档案。
     *
     * @param teamId  long 团队标识
     * @param userId  long 用户标识
     * @param request DeletePersona 删除请求
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> deletePersona(long teamId, long userId, DeletePersona request) {
        return database.sql("""
                DELETE FROM viral_clone_personas
                WHERE persona_id = :id AND team_id = :team AND user_id = :owner AND version = :version
                """)
                .bind("id", request.personaId())
                .bind("team", teamId)
                .bind("owner", userId)
                .bind("version", request.version())
                .fetch()
                .rowsUpdated();
    }

    /**
     * 按幂等标识查询已受理的任务编号。
     *
     * @param teamId    long 团队标识
     * @param userId    long 用户标识
     * @param requestId UUID 幂等标识
     * @return Mono<String> 已存在任务标识
     */
    public Mono<String> findExistingJobId(long teamId, long userId, UUID requestId) {
        return database.sql("""
                SELECT id FROM viral_clone_jobs
                WHERE team_id = :team AND user_id = :owner AND request_id = :requestId
                """)
                .bind("team", teamId)
                .bind("owner", userId)
                .bind("requestId", requestId)
                .map((row, metadata) -> row.get("id", String.class))
                .one();
    }

    /**
     * 创建新的爆款复刻主任务记录。
     *
     * @param job JobRow 待写入任务
     * @return Mono<Long> 写入行数
     */
    public Mono<Long> insertJob(JobRow job) {
        var spec = database.sql("""
                INSERT INTO viral_clone_jobs(
                    id, team_id, user_id, storage_id_snapshot, request_id, tool_key, status,
                    pause_at_checkpoints, audio_strategy, inputs, analysis_summary, result_data,
                    composition_spec, blueprint_id, batch_id, template_id, internal_prompt_snapshot,
                    progress, error_message
                )
                SELECT :id, :team, :owner, :storageSnapshot, :requestId, t.tool_key, :status,
                       :pauseAtCheckpoints, :audioStrategy, CAST(:inputs AS jsonb),
                       '{}'::jsonb, '{}'::jsonb, CAST(:compositionSpec AS jsonb),
                       :blueprintId, :batchId, :templateId, CAST(:internalPromptSnapshot AS jsonb),
                       :progress, ''
                FROM viral_clone_tools t
                WHERE t.tool_key = :toolKey AND t.version = :version
                """)
                .bind("id", job.id())
                .bind("team", job.teamId())
                .bind("owner", job.userId())
                .bind("requestId", job.requestId())
                .bind("toolKey", job.toolKey())
                .bind("version", job.inputs().version())
                .bind("status", job.status())
                .bind("pauseAtCheckpoints", job.pauseAtCheckpoints())
                .bind("audioStrategy", job.audioStrategy())
                .bind("inputs", JSON.toJSONString(job.inputs()))
                .bind("compositionSpec", job.compositionSpec() == null ? "{}" : JSON.toJSONString(job.compositionSpec()))
                .bind("internalPromptSnapshot", job.internalPromptSnapshot() == null ? "{}" : JSON.toJSONString(job.internalPromptSnapshot()))
                .bind("progress", job.progress());
        spec = job.blueprintId() == null ? spec.bindNull("blueprintId", UUID.class) : spec.bind("blueprintId", job.blueprintId());
        spec = job.batchId() == null ? spec.bindNull("batchId", UUID.class) : spec.bind("batchId", job.batchId());
        spec = job.templateId() == null ? spec.bindNull("templateId", UUID.class) : spec.bind("templateId", job.templateId());
        if (job.storageIdSnapshot() == null) {
            spec = spec.bindNull("storageSnapshot", String.class);
        } else {
            spec = spec.bind("storageSnapshot", job.storageIdSnapshot());
        }
        return spec.fetch().rowsUpdated();
    }

    /**
     * 后台执行器按主键读取完整任务记录。
     *
     * @param jobId String 任务标识
     * @return Mono<JobRow> 任务记录
     */
    public Mono<JobRow> findJob(String jobId) {
        return database.sql("""
                SELECT j.id, j.team_id, j.user_id, j.storage_id_snapshot, j.request_id, j.tool_key, j.status,
                       j.pause_at_checkpoints, j.audio_strategy, j.inputs::text AS inputs,
                       j.analysis_task_id, j.anchor_shot_index, j.analysis_attempt,
                       j.analysis_task_ids::text AS analysis_task_ids,
                       j.composition_version, j.composition_spec::text AS composition_spec,
                       j.blueprint_id, j.batch_id, j.template_id,
                       j.internal_prompt_snapshot::text AS internal_prompt_snapshot,
                       COALESCE(tpl.title, j.internal_prompt_snapshot->>'templateTitle') AS template_title,
                       j.analysis_summary::text AS analysis_summary,
                       j.result_data::text AS result_data, j.progress, j.error_message,
                       j.created_at, j.updated_at
                FROM viral_clone_jobs j
                LEFT JOIN viral_clone_templates tpl ON tpl.id = j.template_id
                WHERE j.id = :id
                """)
                .bind("id", jobId)
                .map((row, metadata) -> mapJobRow(row))
                .one();
    }

    /**
     * 按团队和用户归属读取完整任务记录。
     *
     * @param teamId long 团队标识
     * @param userId long 用户标识
     * @param jobId  String 任务标识
     * @return Mono<JobRow> 任务记录
     */
    public Mono<JobRow> findOwnedJob(long teamId, long userId, String jobId) {
        return database.sql("""
                SELECT j.id, j.team_id, j.user_id, j.storage_id_snapshot, j.request_id, j.tool_key, j.status,
                       j.pause_at_checkpoints, j.audio_strategy, j.inputs::text AS inputs,
                       j.analysis_task_id, j.anchor_shot_index, j.analysis_attempt,
                       j.analysis_task_ids::text AS analysis_task_ids,
                       j.composition_version, j.composition_spec::text AS composition_spec,
                       j.blueprint_id, j.batch_id, j.template_id,
                       j.internal_prompt_snapshot::text AS internal_prompt_snapshot,
                       COALESCE(tpl.title, j.internal_prompt_snapshot->>'templateTitle') AS template_title,
                       j.analysis_summary::text AS analysis_summary,
                       j.result_data::text AS result_data, j.progress, j.error_message,
                       j.created_at, j.updated_at
                FROM viral_clone_jobs j
                LEFT JOIN viral_clone_templates tpl ON tpl.id = j.template_id
                WHERE j.id = :id AND j.team_id = :team AND j.user_id = :owner
                """)
                .bind("id", jobId)
                .bind("team", teamId)
                .bind("owner", userId)
                .map((row, metadata) -> mapJobRow(row))
                .one();
    }

    /**
     * 原子认领可执行任务并设置租约过期时间。
     *
     * @param jobId        String 任务标识
     * @param leaseSeconds int 租约秒数
     * @return Mono<Boolean> 是否成功认领
     */
    public Mono<Boolean> claimJob(String jobId, int leaseSeconds) {
        return database.sql("""
                UPDATE viral_clone_jobs
                SET lease_expires_at = now() + (:leaseSeconds * interval '1 second'),
                    updated_at = now()
                WHERE id = :id
                  AND status IN ('pending','analyzing','generatingFrames','generatingVideos')
                  AND (lease_expires_at IS NULL OR lease_expires_at < now())
                """)
                .bind("id", jobId)
                .bind("leaseSeconds", leaseSeconds)
                .fetch()
                .rowsUpdated()
                .map(rows -> rows > 0);
    }

    /**
     * 续期运行中任务的执行租约。
     *
     * @param jobId        String 任务标识
     * @param leaseSeconds int 租约秒数
     * @return Mono<Boolean> 是否仍在执行阶段并续期成功
     */
    public Mono<Boolean> renewLease(String jobId, int leaseSeconds) {
        return database.sql("""
                UPDATE viral_clone_jobs
                SET lease_expires_at = now() + (:leaseSeconds * interval '1 second'),
                    updated_at = now()
                WHERE id = :id
                  AND status IN ('pending','analyzing','generatingFrames','generatingVideos')
                """)
                .bind("id", jobId)
                .bind("leaseSeconds", leaseSeconds)
                .fetch()
                .rowsUpdated()
                .map(rows -> rows > 0);
    }

    /**
     * 查询服务重启或租约过期后需要恢复入队的活跃任务标识。
     *
     * @return Flux<String> 任务标识列表
     */
    public Flux<String> listRecoverableJobIds() {
        return database.sql("""
                SELECT id FROM viral_clone_jobs
                WHERE status IN ('pending','analyzing','generatingFrames','generatingVideos')
                  AND (lease_expires_at IS NULL OR lease_expires_at < now())
                ORDER BY created_at ASC
                LIMIT 50
                """)
                .map((row, metadata) -> row.get("id", String.class))
                .all();
    }

    /**
     * 更新主任务状态、进度、错误信息及租约释放标记。
     *
     * @param jobId        String 任务标识
     * @param status       String 新状态
     * @param progress     int 进度百分比
     * @param errorMessage String 错误描述（空串表示清空）
     * @param clearLease   boolean 是否清除租约
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> updateJobState(String jobId, String status, int progress, String errorMessage, boolean clearLease) {
        String sql = clearLease ? """
                UPDATE viral_clone_jobs
                SET status = :status, progress = :progress, error_message = :errorMessage,
                    lease_expires_at = NULL, updated_at = now()
                WHERE id = :id AND status <> 'canceled'
                """ : """
                UPDATE viral_clone_jobs
                SET status = :status, progress = :progress, error_message = :errorMessage,
                    updated_at = now()
                WHERE id = :id AND status <> 'canceled'
                """;
        return database.sql(sql)
                .bind("id", jobId)
                .bind("status", status)
                .bind("progress", progress)
                .bind("errorMessage", errorMessage == null ? "" : errorMessage)
                .fetch()
                .rowsUpdated();
    }

    /**
     * 强制取消任务并释放执行租约。
     *
     * @param teamId long 团队标识
     * @param userId long 用户标识
     * @param jobId  String 任务标识
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> cancelOwnedJob(long teamId, long userId, String jobId) {
        return database.sql("""
                UPDATE viral_clone_jobs
                SET status = 'canceled', error_message = '', lease_expires_at = NULL, updated_at = now()
                WHERE id = :id AND team_id = :team AND user_id = :owner
                  AND status NOT IN ('success','canceled')
                """)
                .bind("id", jobId)
                .bind("team", teamId)
                .bind("owner", userId)
                .fetch()
                .rowsUpdated();
    }

    /**
     * 保存视频分析子任务标识。
     *
     * @param jobId          String 主任务标识
     * @param analysisTaskId String 分析任务标识
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> updateAnalysisTaskId(String jobId, String analysisTaskId) {
        return database.sql("""
                UPDATE viral_clone_jobs
                SET analysis_task_id = :taskId, updated_at = now()
                WHERE id = :id
                """)
                .bind("id", jobId)
                .bind("taskId", analysisTaskId)
                .fetch()
                .rowsUpdated();
    }

    /**
     * 写入分析汇总并推进主任务到下一状态。
     *
     * @param jobId      String 任务标识
     * @param summary    AnalysisSummary 整体拆解摘要
     * @param nextStatus String 下一阶段状态
     * @param progress   int 进度
     * @param clearLease boolean 是否清空租约
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> updateJobAnalysis(String jobId, AnalysisSummary summary, String nextStatus, int progress, boolean clearLease) {
        String sql = clearLease ? """
                UPDATE viral_clone_jobs
                SET analysis_summary = CAST(:summary AS jsonb), status = :status, progress = :progress,
                    error_message = '', lease_expires_at = NULL, updated_at = now()
                WHERE id = :id AND status <> 'canceled'
                """ : """
                UPDATE viral_clone_jobs
                SET analysis_summary = CAST(:summary AS jsonb), status = :status, progress = :progress,
                    error_message = '', updated_at = now()
                WHERE id = :id AND status <> 'canceled'
                """;
        return database.sql(sql)
                .bind("id", jobId)
                .bind("summary", JSON.toJSONString(summary))
                .bind("status", nextStatus)
                .bind("progress", progress)
                .fetch()
                .rowsUpdated();
    }

    /**
     * 原子单调递增更新运行中任务进度，防止并发分支覆盖终态或导致进度倒退。
     *
     * @param jobId          String 任务标识
     * @param expectedStatus String 期望的当前运行态
     * @param progress       int 新进度百分比
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> updateJobProgressMonotonic(String jobId, String expectedStatus, int progress) {
        return database.sql("""
                UPDATE viral_clone_jobs
                SET progress = GREATEST(progress, :progress), updated_at = now()
                WHERE id = :id AND status = :expectedStatus
                """)
                .bind("id", jobId)
                .bind("expectedStatus", expectedStatus)
                .bind("progress", progress)
                .fetch()
                .rowsUpdated();
    }

    /**
     * 更新全片包装配置并递增乐观版本号（仅限非运行中状态，0 积分触发前端重新合片）。
     *
     * @param jobId           String 任务标识
     * @param compositionSpec JSONObject 新包装配置
     * @return Mono<Integer> 递增后的新版本号，状态不允许时返回空
     */
    public Mono<Integer> updateCompositionSpec(String jobId, JSONObject compositionSpec) {
        return database.sql("""
                UPDATE viral_clone_jobs
                SET composition_spec = CAST(:spec AS jsonb),
                    composition_version = composition_version + 1,
                    updated_at = now()
                WHERE id = :id
                  AND status IN ('waitingScript','waitingFrames','composing','success','failed')
                RETURNING composition_version
                """)
                .bind("id", jobId)
                .bind("spec", compositionSpec == null ? "{}" : JSON.toJSONString(compositionSpec))
                .map((row, metadata) -> row.get("composition_version", Integer.class))
                .one();
    }

    /**
     * 更新单镜头视觉包装数据（保留未来语音对齐字段）。
     *
     * @param jobId       String 任务标识
     * @param shotIndex   int 镜头序号
     * @param overlayData JSONObject 包装配置 JSON
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> updateShotOverlay(String jobId, int shotIndex, JSONObject overlayData) {
        return database.sql("""
                UPDATE viral_clone_shots
                SET overlay_data = CAST(:overlayData AS jsonb), updated_at = now()
                WHERE job_id = :jobId AND shot_index = :shotIndex
                """)
                .bind("jobId", jobId)
                .bind("shotIndex", shotIndex)
                .bind("overlayData", overlayData == null ? "{}" : JSON.toJSONString(overlayData))
                .fetch()
                .rowsUpdated();
    }

    /**
     * 统计指定用户当前正在占用全局队列槽位的活跃任务数（用于批量变体并发限流）。
     *
     * @param teamId long 团队标识
     * @param userId long 用户标识
     * @return Mono<Long> 活跃任务数
     */
    public Mono<Long> countActiveJobsForUser(long teamId, long userId) {
        return database.sql("""
                SELECT count(*) AS cnt FROM viral_clone_jobs
                WHERE team_id = :teamId AND user_id = :userId
                  AND status IN ('pending','analyzing','generatingFrames','generatingVideos')
                """)
                .bind("teamId", teamId)
                .bind("userId", userId)
                .map((row, metadata) -> row.get("cnt", Long.class))
                .one()
                .defaultIfEmpty(0L);
    }

    /**
     * 查询可晋升为 pending 入队的 batchQueued 任务（单用户活跃上限 2，防队头阻塞）。
     *
     * @return Flux<String> 可晋升任务标识
     */
    public Flux<String> listPromotableBatchQueuedJobIds() {
        return database.sql("""
                WITH user_active AS (
                    SELECT team_id, user_id, count(*) AS cnt
                    FROM viral_clone_jobs
                    WHERE status IN ('pending','analyzing','generatingFrames','generatingVideos')
                    GROUP BY team_id, user_id
                ),
                candidates AS (
                    SELECT j.id,
                           row_number() OVER (PARTITION BY j.team_id, j.user_id ORDER BY j.created_at ASC, j.id ASC) AS rn,
                           COALESCE(ua.cnt, 0) AS active_cnt
                    FROM viral_clone_jobs j
                    LEFT JOIN user_active ua ON ua.team_id = j.team_id AND ua.user_id = j.user_id
                    WHERE j.status = 'batchQueued'
                )
                SELECT id FROM candidates
                WHERE active_cnt + rn <= 2
                LIMIT 10
                """)
                .map((row, metadata) -> row.get("id", String.class))
                .all();
    }

    /**
     * 原子晋升 batchQueued 任务为 pending 准备入队。
     *
     * @param jobId String 任务标识
     * @return Mono<Boolean> 是否晋升成功
     */
    public Mono<Boolean> promoteBatchQueuedJob(String jobId) {
        return database.sql("""
                UPDATE viral_clone_jobs
                SET status = 'pending', updated_at = now()
                WHERE id = :id AND status = 'batchQueued'
                """)
                .bind("id", jobId)
                .fetch()
                .rowsUpdated()
                .map(rows -> rows > 0);
    }

    /**
     * 查询指定批次下的全部子任务摘要。
     *
     * @param teamId  long 团队标识
     * @param userId  long 用户标识
     * @param batchId UUID 批次标识
     * @return Flux<JobSummaryRow> 子任务列表
     */
    public Flux<JobSummaryRow> listBatchJobs(long teamId, long userId, UUID batchId) {
        return database.sql("""
                SELECT j.id, j.tool_key, j.status, j.progress, j.pause_at_checkpoints, j.audio_strategy,
                       j.inputs::text AS inputs, j.result_data::text AS result_data, j.error_message,
                       j.template_id,
                       COALESCE(tpl.title, j.internal_prompt_snapshot->>'templateTitle') AS template_title,
                       j.created_at, j.updated_at,
                       COALESCE(s.shot_count, 0) AS shot_count,
                       COALESCE(s.completed_shots, 0) AS completed_shots
                FROM viral_clone_jobs j
                LEFT JOIN viral_clone_templates tpl ON tpl.id = j.template_id
                LEFT JOIN LATERAL (
                    SELECT count(*)::integer AS shot_count,
                           count(*) FILTER (WHERE status = 'success')::integer AS completed_shots
                    FROM viral_clone_shots
                    WHERE job_id = j.id
                ) s ON true
                WHERE j.team_id = :team AND j.user_id = :owner AND j.batch_id = :batchId
                ORDER BY j.created_at ASC, j.id ASC
                """)
                .bind("team", teamId)
                .bind("owner", userId)
                .bind("batchId", batchId)
                .map((row, metadata) -> new JobSummaryRow(
                        row.get("id", String.class),
                        row.get("tool_key", String.class),
                        row.get("status", String.class),
                        row.get("progress", Integer.class),
                        Boolean.TRUE.equals(row.get("pause_at_checkpoints", Boolean.class)),
                        row.get("audio_strategy", String.class),
                        JSON.parseObject(row.get("inputs", String.class), CloneInput.class),
                        JSON.parseObject(row.get("result_data", String.class), ResultData.class),
                        row.get("shot_count", Integer.class),
                        row.get("completed_shots", Integer.class),
                        row.get("error_message", String.class),
                        formatTime(row.get("created_at", OffsetDateTime.class)),
                        formatTime(row.get("updated_at", OffsetDateTime.class)),
                        row.get("template_id", UUID.class),
                        row.get("template_title", String.class)))
                .all();
    }

    /**
     * 更新主任务锚点镜头序号。
     *
     * @param jobId           String 任务标识
     * @param anchorShotIndex int 锚点镜头序号（> 0）
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> updateAnchorShotIndex(String jobId, int anchorShotIndex) {
        return database.sql("""
                UPDATE viral_clone_jobs
                SET anchor_shot_index = :anchorShotIndex, updated_at = now()
                WHERE id = :id AND status <> 'canceled'
                """)
                .bind("id", jobId)
                .bind("anchorShotIndex", Math.max(1, anchorShotIndex))
                .fetch()
                .rowsUpdated();
    }

    /**
     * 原子累加分析修复重试次数并追加记录子任务标识。
     *
     * @param jobId  String 任务标识
     * @param taskId String 分析子任务标识
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> incrementAnalysisAttemptAndRecordTask(String jobId, String taskId) {
        return database.sql("""
                UPDATE viral_clone_jobs
                SET analysis_attempt = analysis_attempt + 1,
                    analysis_task_id = :taskId,
                    analysis_task_ids = analysis_task_ids || to_jsonb(:taskId::text),
                    updated_at = now()
                WHERE id = :id
                """)
                .bind("id", jobId)
                .bind("taskId", taskId)
                .fetch()
                .rowsUpdated();
    }

    /**
     * 记录多模态分析批次任务标识。
     *
     * @param jobId  String 任务标识
     * @param taskId String 分析子任务标识
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> appendAnalysisTaskId(String jobId, String taskId) {
        return database.sql("""
                UPDATE viral_clone_jobs
                SET analysis_task_id = :taskId,
                    analysis_task_ids = CASE
                        WHEN analysis_task_ids @> to_jsonb(:taskId::text) THEN analysis_task_ids
                        ELSE analysis_task_ids || to_jsonb(:taskId::text)
                    END,
                    updated_at = now()
                WHERE id = :id
                """)
                .bind("id", jobId)
                .bind("taskId", taskId)
                .fetch()
                .rowsUpdated();
    }

    /**
     * 写入单镜失败状态与错误详情（保留其余已完成镜头产物）。
     *
     * @param jobId        String 任务标识
     * @param shotIndex    int 镜头序号
     * @param errorMessage String 错误信息
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> updateShotFailed(String jobId, int shotIndex, String errorMessage) {
        String safe = errorMessage == null ? "" : errorMessage;
        if (safe.length() > 500) {
            safe = safe.substring(0, 500);
        }
        return database.sql("""
                UPDATE viral_clone_shots
                SET status = 'failed', error_message = :errorMessage, updated_at = now()
                WHERE job_id = :jobId AND shot_index = :shotIndex
                """)
                .bind("jobId", jobId)
                .bind("shotIndex", shotIndex)
                .bind("errorMessage", safe)
                .fetch()
                .rowsUpdated();
    }

    /**
     * 仅重置失败或缺失产物的镜头以续跑，保留已成功镜头避免重复扣费。
     *
     * @param jobId String 任务标识
     * @param stage String 目标续跑阶段（frame / video）
     * @return Mono<Long> 主任务更新行数
     */
    public Mono<Long> resetFailedShotsForRetry(String jobId, String stage) {
        Mono<Long> resetShots = "frame".equals(stage)
                ? database.sql("""
                        UPDATE viral_clone_shots
                        SET frame_task_id = NULL, status = 'pending', error_message = '', updated_at = now()
                        WHERE job_id = :jobId AND (frame_storage_key IS NULL OR frame_storage_key = '')
                        """).bind("jobId", jobId).fetch().rowsUpdated()
                : database.sql("""
                        UPDATE viral_clone_shots
                        SET video_task_id = NULL, status = 'frameReady', error_message = '', updated_at = now()
                        WHERE job_id = :jobId AND (video_storage_key IS NULL OR video_storage_key = '')
                        """).bind("jobId", jobId).fetch().rowsUpdated();
        String nextStatus = "frame".equals(stage) ? "generatingFrames" : "generatingVideos";
        int nextProgress = "frame".equals(stage) ? 35 : 65;
        return resetShots.then(database.sql("""
                UPDATE viral_clone_jobs
                SET status = :status, progress = GREATEST(progress, :progress),
                    error_message = '', lease_expires_at = NULL, updated_at = now()
                WHERE id = :id AND status <> 'canceled'
                """)
                .bind("id", jobId)
                .bind("status", nextStatus)
                .bind("progress", nextProgress)
                .fetch()
                .rowsUpdated());
    }

    /**
     * 重抽锚点镜首帧并选择级联时，清空非锚点镜头的首帧与视频产物以便按新锚点重绘。
     *
     * @param jobId           String 任务标识
     * @param anchorShotIndex int 锚点镜头序号
     * @return Mono<Long> 受影响镜头数
     */
    public Mono<Long> resetNonAnchorShotsForCascade(String jobId, int anchorShotIndex) {
        return database.sql("""
                UPDATE viral_clone_shots
                SET frame_task_id = NULL, frame_storage_key = NULL,
                    video_task_id = NULL, video_storage_key = NULL, video_mode = NULL,
                    status = 'pending', error_message = '', updated_at = now()
                WHERE job_id = :jobId AND shot_index <> :anchorShotIndex
                """)
                .bind("jobId", jobId)
                .bind("anchorShotIndex", anchorShotIndex)
                .fetch()
                .rowsUpdated();
    }

    /**
     * 保存最终成片元数据并标记任务完成。
     *
     * @param jobId      String 任务标识
     * @param resultData ResultData 成片结果
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> updateJobSuccess(String jobId, ResultData resultData) {
        return database.sql("""
                UPDATE viral_clone_jobs
                SET result_data = CAST(:resultData AS jsonb), status = 'success', progress = 100,
                    error_message = '', lease_expires_at = NULL, updated_at = now()
                WHERE id = :id AND status <> 'canceled'
                """)
                .bind("id", jobId)
                .bind("resultData", JSON.toJSONString(resultData))
                .fetch()
                .rowsUpdated();
    }

    /**
     * 写入客户端合成回传的成片元数据并更新音频策略与成功状态（兼容无版本校验调用）。
     *
     * @param jobId         String 任务标识
     * @param audioStrategy String 生效的音频策略
     * @param resultData    ResultData 成片结果元数据
     * @return Mono<Long> 更新行数
     */
    public Mono<Long> completeJobComposition(String jobId, String audioStrategy, ResultData resultData) {
        return completeJobComposition(jobId, audioStrategy, resultData, null);
    }

    /**
     * 写入客户端合成回传的成片元数据并校验可选包装版本号，防止旧合片覆盖新包装。
     *
     * @param jobId                      String 任务标识
     * @param audioStrategy              String 生效的音频策略
     * @param resultData                 ResultData 成片结果元数据
     * @param expectedCompositionVersion Integer 期望包装版本号（可为空）
     * @return Mono<Long> 更新行数（版本冲突时返回 0）
     */
    public Mono<Long> completeJobComposition(String jobId, String audioStrategy, ResultData resultData,
                                             Integer expectedCompositionVersion) {
        var spec = database.sql("""
                UPDATE viral_clone_jobs
                SET audio_strategy = :audioStrategy,
                    result_data = CAST(:resultData AS jsonb),
                    status = 'success',
                    progress = 100,
                    error_message = '',
                    lease_expires_at = NULL,
                    updated_at = now()
                WHERE id = :id AND status <> 'canceled'
                  AND (CAST(:expectedVersion AS integer) IS NULL OR composition_version = CAST(:expectedVersion AS integer))
                """)
                .bind("id", jobId)
                .bind("audioStrategy", audioStrategy)
                .bind("resultData", JSON.toJSONString(resultData));
        spec = expectedCompositionVersion == null
                ? spec.bindNull("expectedVersion", Integer.class)
                : spec.bind("expectedVersion", expectedCompositionVersion);
        return spec.fetch().rowsUpdated();
    }

    /**
     * 重置任务至「1. 拆解分析」阶段：清空旧分析结果、成片与分镜记录并释放租约。
     *
     * @param jobId String 任务标识
     * @return Mono<Long> 主任务更新行数
     */
    public Mono<Long> resetJobForAnalyzeRetry(String jobId) {
        return database.sql("DELETE FROM viral_clone_shots WHERE job_id = :jobId")
                .bind("jobId", jobId)
                .fetch()
                .rowsUpdated()
                .then(database.sql("""
                        UPDATE viral_clone_jobs
                        SET analysis_task_id = NULL,
                            analysis_summary = '{}'::jsonb,
                            result_data = '{}'::jsonb,
                            status = 'pending',
                            progress = 0,
                            error_message = '',
                            lease_expires_at = NULL,
                            updated_at = now()
                        WHERE id = :id AND status <> 'canceled'
                        """)
                        .bind("id", jobId)
                        .fetch()
                        .rowsUpdated());
    }

    /**
     * 重置任务至「2. 首帧实景图」阶段：保留分镜脚本，清空首帧/视频产物与成片并释放租约。
     *
     * @param jobId String 任务标识
     * @return Mono<Long> 主任务更新行数
     */
    public Mono<Long> resetJobForFramesRetry(String jobId) {
        return database.sql("""
                UPDATE viral_clone_shots
                SET frame_task_id = NULL,
                    frame_storage_key = NULL,
                    video_task_id = NULL,
                    video_storage_key = NULL,
                    video_mode = NULL,
                    status = 'pending',
                    error_message = '',
                    updated_at = now()
                WHERE job_id = :jobId
                """)
                .bind("jobId", jobId)
                .fetch()
                .rowsUpdated()
                .then(database.sql("""
                        UPDATE viral_clone_jobs
                        SET result_data = '{}'::jsonb,
                            status = 'generatingFrames',
                            progress = 35,
                            error_message = '',
                            lease_expires_at = NULL,
                            updated_at = now()
                        WHERE id = :id AND status <> 'canceled'
                        """)
                        .bind("id", jobId)
                        .fetch()
                        .rowsUpdated());
    }

    /**
     * 重置任务至「3. 视频生成」阶段：保留首帧实景图，清空各镜视频与成片并释放租约。
     *
     * @param jobId String 任务标识
     * @return Mono<Long> 主任务更新行数
     */
    public Mono<Long> resetJobForVideosRetry(String jobId) {
        return database.sql("""
                UPDATE viral_clone_shots
                SET video_task_id = NULL,
                    video_storage_key = NULL,
                    video_mode = NULL,
                    status = 'frameReady',
                    error_message = '',
                    updated_at = now()
                WHERE job_id = :jobId
                """)
                .bind("jobId", jobId)
                .fetch()
                .rowsUpdated()
                .then(database.sql("""
                        UPDATE viral_clone_jobs
                        SET result_data = '{}'::jsonb,
                            status = 'generatingVideos',
                            progress = 65,
                            error_message = '',
                            lease_expires_at = NULL,
                            updated_at = now()
                        WHERE id = :id AND status <> 'canceled'
                        """)
                        .bind("id", jobId)
                        .fetch()
                        .rowsUpdated());
    }

    /**
     * 重建并写入任务的全部拆解分镜记录。
     *
     * @param jobId String 任务标识
     * @param shots List<ShotRow> 分镜列表
     * @return Mono<Void> 写入完成信号
     */
    public Mono<Void> replaceShots(String jobId, List<ShotRow> shots) {
        return database.sql("DELETE FROM viral_clone_shots WHERE job_id = :jobId")
                .bind("jobId", jobId)
                .fetch()
                .rowsUpdated()
                .thenMany(Flux.fromIterable(shots).concatMap(this::insertShot))
                .then();
    }

    private Mono<Long> insertShot(ShotRow shot) {
        var spec = database.sql("""
                INSERT INTO viral_clone_shots(
                    job_id, shot_index, start_ms, end_ms, duration_seconds,
                    source_frame_key, source_clip_key, contact_sheet_key, overlay_data, script_data,
                    frame_task_id, frame_storage_key, frame_attempt,
                    video_task_id, video_storage_key, video_mode, video_attempt,
                    status, error_message
                ) VALUES (
                    :jobId, :shotIndex, :startMs, :endMs, :durationSeconds,
                    :sourceFrameKey, :sourceClipKey, :contactSheetKey, CAST(:overlayData AS jsonb),
                    CAST(:scriptData AS jsonb),
                    :frameTaskId, :frameStorageKey, :frameAttempt,
                    :videoTaskId, :videoStorageKey, :videoMode, :videoAttempt,
                    :status, :errorMessage
                )
                """)
                .bind("jobId", shot.jobId())
                .bind("shotIndex", shot.shotIndex())
                .bind("startMs", shot.startMs())
                .bind("endMs", shot.endMs())
                .bind("durationSeconds", shot.durationSeconds())
                .bind("overlayData", shot.overlayData() == null ? "{}" : JSON.toJSONString(shot.overlayData()))
                .bind("scriptData", JSON.toJSONString(shot.scriptData()))
                .bind("frameAttempt", shot.frameAttempt())
                .bind("videoAttempt", shot.videoAttempt())
                .bind("status", shot.status())
                .bind("errorMessage", shot.errorMessage() == null ? "" : shot.errorMessage());
        spec = bindNullableString(spec, "sourceFrameKey", shot.sourceFrameKey());
        spec = bindNullableString(spec, "sourceClipKey", shot.sourceClipKey());
        spec = bindNullableString(spec, "contactSheetKey", shot.contactSheetKey());
        spec = bindNullableString(spec, "frameTaskId", shot.frameTaskId());
        spec = bindNullableString(spec, "frameStorageKey", shot.frameStorageKey());
        spec = bindNullableString(spec, "videoTaskId", shot.videoTaskId());
        spec = bindNullableString(spec, "videoStorageKey", shot.videoStorageKey());
        spec = bindNullableString(spec, "videoMode", shot.videoMode());
        return spec.fetch().rowsUpdated();
    }

    /**
     * 按序号升序读取任务全部分镜。
     *
     * @param jobId String 任务标识
     * @return Flux<ShotRow> 分镜列表
     */
    public Flux<ShotRow> listShots(String jobId) {
        return database.sql("""
                SELECT job_id, shot_index, start_ms, end_ms, duration_seconds,
                       source_frame_key, source_clip_key, contact_sheet_key,
                       overlay_data::text AS overlay_data, script_data::text AS script_data,
                       frame_task_id, frame_storage_key, frame_attempt,
                       video_task_id, video_storage_key, video_mode, video_attempt,
                       status, error_message
                FROM viral_clone_shots
                WHERE job_id = :jobId
                ORDER BY shot_index ASC
                """)
                .bind("jobId", jobId)
                .map((row, metadata) -> mapShotRow(row))
                .all();
    }

    /**
     * 更新单个分镜的脚本与提示词内容。
     *
     * @param jobId      String 任务标识
     * @param shotIndex  int 镜头序号
     * @param scriptData ShotScriptData 新脚本
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> updateShotScript(String jobId, int shotIndex, ShotScriptData scriptData) {
        return database.sql("""
                UPDATE viral_clone_shots
                SET script_data = CAST(:scriptData AS jsonb), updated_at = now()
                WHERE job_id = :jobId AND shot_index = :shotIndex
                """)
                .bind("jobId", jobId)
                .bind("shotIndex", shotIndex)
                .bind("scriptData", JSON.toJSONString(scriptData))
                .fetch()
                .rowsUpdated();
    }

    /**
     * 标记单个分镜开始或重新生成首帧实景图。
     *
     * @param jobId       String 任务标识
     * @param shotIndex   int 镜头序号
     * @param frameTaskId String 生图任务标识
     * @param status      String 镜头状态
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> updateShotFrameTask(String jobId, int shotIndex, String frameTaskId, String status) {
        var spec = database.sql("""
                UPDATE viral_clone_shots
                SET frame_task_id = :taskId, frame_attempt = frame_attempt + 1,
                    status = :status, error_message = '', updated_at = now()
                WHERE job_id = :jobId AND shot_index = :shotIndex
                  AND EXISTS (SELECT 1 FROM viral_clone_jobs WHERE id = :jobId AND status <> 'canceled')
                """)
                .bind("jobId", jobId)
                .bind("shotIndex", shotIndex)
                .bind("status", status);
        spec = bindNullableString(spec, "taskId", frameTaskId);
        return spec.fetch().rowsUpdated();
    }

    /**
     * 写入单镜首帧替换图生成结果。
     *
     * @param jobId           String 任务标识
     * @param shotIndex       int 镜头序号
     * @param frameStorageKey String 首帧图存储键
     * @param status          String 镜头状态
     * @param errorMessage    String 错误描述
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> updateShotFrameResult(String jobId, int shotIndex, String frameStorageKey,
                                            String status, String errorMessage) {
        var spec = database.sql("""
                UPDATE viral_clone_shots
                SET frame_storage_key = :frameKey, status = :status,
                    error_message = :errorMessage, updated_at = now()
                WHERE job_id = :jobId AND shot_index = :shotIndex
                """)
                .bind("jobId", jobId)
                .bind("shotIndex", shotIndex)
                .bind("status", status)
                .bind("errorMessage", errorMessage == null ? "" : errorMessage);
        spec = bindNullableString(spec, "frameKey", frameStorageKey);
        return spec.fetch().rowsUpdated();
    }

    /**
     * 标记单个分镜开始生成或重抽视频，并清理旧的视频存储键以触发合片刷新。
     *
     * @param jobId       String 任务标识
     * @param shotIndex   int 镜头序号
     * @param videoTaskId String 视频任务标识
     * @param videoMode   String 使用的视频模式
     * @param status      String 镜头状态
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> updateShotVideoTask(String jobId, int shotIndex, String videoTaskId,
                                            String videoMode, String status) {
        var spec = database.sql("""
                UPDATE viral_clone_shots
                SET video_task_id = :taskId, video_mode = :videoMode,
                    video_attempt = video_attempt + 1, status = :status,
                    error_message = '', updated_at = now()
                WHERE job_id = :jobId AND shot_index = :shotIndex
                  AND EXISTS (SELECT 1 FROM viral_clone_jobs WHERE id = :jobId AND status <> 'canceled')
                """)
                .bind("jobId", jobId)
                .bind("shotIndex", shotIndex)
                .bind("status", status);
        spec = bindNullableString(spec, "taskId", videoTaskId);
        spec = bindNullableString(spec, "videoMode", videoMode);
        return spec.fetch().rowsUpdated();
    }

    /**
     * 清空指定分镜的视频结果并回退状态以触发单镜重做。
     *
     * @param jobId     String 任务标识
     * @param shotIndex int 镜头序号
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> resetShotForVideoRegeneration(String jobId, int shotIndex) {
        return database.sql("""
                UPDATE viral_clone_shots
                SET video_task_id = NULL, video_storage_key = NULL, video_mode = NULL,
                    status = 'frameReady', error_message = '', updated_at = now()
                WHERE job_id = :jobId AND shot_index = :shotIndex
                """)
                .bind("jobId", jobId)
                .bind("shotIndex", shotIndex)
                .fetch()
                .rowsUpdated();
    }

    /**
     * 清空指定分镜的首帧图结果以触发单张重抽。
     *
     * @param jobId     String 任务标识
     * @param shotIndex int 镜头序号
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> resetShotForFrameRegeneration(String jobId, int shotIndex) {
        return database.sql("""
                UPDATE viral_clone_shots
                SET frame_task_id = NULL, frame_storage_key = NULL,
                    video_task_id = NULL, video_storage_key = NULL, video_mode = NULL,
                    status = 'pending', error_message = '', updated_at = now()
                WHERE job_id = :jobId AND shot_index = :shotIndex
                """)
                .bind("jobId", jobId)
                .bind("shotIndex", shotIndex)
                .fetch()
                .rowsUpdated();
    }

    /**
     * 写入单镜视频生成结果。
     *
     * @param jobId           String 任务标识
     * @param shotIndex       int 镜头序号
     * @param videoStorageKey String 视频存储键
     * @param videoMode       String 生成轨模式
     * @param status          String 镜头状态
     * @param errorMessage    String 错误描述
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> updateShotVideoResult(String jobId, int shotIndex, String videoStorageKey,
                                            String videoMode, String status, String errorMessage) {
        var spec = database.sql("""
                UPDATE viral_clone_shots
                SET video_storage_key = :videoKey, video_mode = :videoMode,
                    status = :status, error_message = :errorMessage, updated_at = now()
                WHERE job_id = :jobId AND shot_index = :shotIndex
                """)
                .bind("jobId", jobId)
                .bind("shotIndex", shotIndex)
                .bind("status", status)
                .bind("errorMessage", errorMessage == null ? "" : errorMessage);
        spec = bindNullableString(spec, "videoKey", videoStorageKey);
        spec = bindNullableString(spec, "videoMode", videoMode);
        return spec.fetch().rowsUpdated();
    }

    /**
     * 分页查询当前团队及用户的爆款复刻作品摘要。
     *
     * @param teamId  long 团队标识
     * @param userId  long 用户标识
     * @param toolKey String 指定模式（空串查全部）
     * @param filter  String 状态筛选（空串/running/waiting/success/failed/canceled）
     * @param offset  long 偏移量
     * @return Flux<JobSummaryRow> 作品摘要列表
     */
    public Flux<JobSummaryRow> listJobs(long teamId, long userId, String toolKey, String filter, long offset) {
        return database.sql("""
                SELECT j.id, j.tool_key, j.status, j.progress, j.pause_at_checkpoints, j.audio_strategy,
                       j.inputs::text AS inputs, j.result_data::text AS result_data, j.error_message,
                       j.template_id,
                       COALESCE(tpl.title, j.internal_prompt_snapshot->>'templateTitle') AS template_title,
                       j.created_at, j.updated_at,
                       COALESCE(s.shot_count, 0) AS shot_count,
                       COALESCE(s.completed_shots, 0) AS completed_shots
                FROM viral_clone_jobs j
                LEFT JOIN viral_clone_templates tpl ON tpl.id = j.template_id
                LEFT JOIN LATERAL (
                    SELECT count(*)::integer AS shot_count,
                           count(*) FILTER (WHERE status = 'success')::integer AS completed_shots
                    FROM viral_clone_shots
                    WHERE job_id = j.id
                ) s ON true
                WHERE j.team_id = :team AND j.user_id = :owner
                  AND (:toolKey = '' OR j.tool_key = :toolKey)
                  AND (
                      :filter = ''
                      OR j.status = :filter
                      OR (:filter = 'running' AND j.status IN ('pending','analyzing','generatingFrames','generatingVideos'))
                      OR (:filter = 'waiting' AND j.status IN ('waitingScript','waitingFrames','composing'))
                  )
                ORDER BY j.created_at DESC, j.id DESC
                LIMIT 20 OFFSET :offset
                """)
                .bind("team", teamId)
                .bind("owner", userId)
                .bind("toolKey", toolKey)
                .bind("filter", filter)
                .bind("offset", offset)
                .map((row, metadata) -> new JobSummaryRow(
                        row.get("id", String.class),
                        row.get("tool_key", String.class),
                        row.get("status", String.class),
                        row.get("progress", Integer.class),
                        Boolean.TRUE.equals(row.get("pause_at_checkpoints", Boolean.class)),
                        row.get("audio_strategy", String.class),
                        JSON.parseObject(row.get("inputs", String.class), CloneInput.class),
                        JSON.parseObject(row.get("result_data", String.class), ResultData.class),
                        row.get("shot_count", Integer.class),
                        row.get("completed_shots", Integer.class),
                        row.get("error_message", String.class),
                        formatTime(row.get("created_at", OffsetDateTime.class)),
                        formatTime(row.get("updated_at", OffsetDateTime.class)),
                        row.get("template_id", UUID.class),
                        row.get("template_title", String.class)))
                .all();
    }

    /**
     * 统计符合筛选条件的任务总数、进行中数与待确认数。
     *
     * @param teamId  long 团队标识
     * @param userId  long 用户标识
     * @param toolKey String 指定模式（空串查全部）
     * @param filter  String 状态筛选
     * @return Mono<JobCounts> 统计结果
     */
    public Mono<JobCounts> countJobs(long teamId, long userId, String toolKey, String filter) {
        return database.sql("""
                SELECT count(*) FILTER (WHERE (
                           :filter = ''
                           OR status = :filter
                           OR (:filter = 'running' AND status IN ('pending','analyzing','generatingFrames','generatingVideos'))
                           OR (:filter = 'waiting' AND status IN ('waitingScript','waitingFrames','composing'))
                       )) AS total,
                       count(*) FILTER (WHERE status IN ('pending','analyzing','generatingFrames','generatingVideos')) AS active,
                       count(*) FILTER (WHERE status IN ('waitingScript','waitingFrames','composing')) AS waiting
                FROM viral_clone_jobs
                WHERE team_id = :team AND user_id = :owner
                  AND (:toolKey = '' OR tool_key = :toolKey)
                """)
                .bind("team", teamId)
                .bind("owner", userId)
                .bind("toolKey", toolKey)
                .bind("filter", filter)
                .map((row, metadata) -> new JobCounts(
                        row.get("total", Long.class),
                        row.get("active", Long.class),
                        row.get("waiting", Long.class)))
                .one();
    }

    private JobRow mapJobRow(Row row) {
        Integer anchorVal = row.get("anchor_shot_index", Integer.class);
        Integer attemptVal = row.get("analysis_attempt", Integer.class);
        Integer compVerVal = row.get("composition_version", Integer.class);
        String taskIdsJson = row.get("analysis_task_ids", String.class);
        List<String> taskIds = taskIdsJson == null || taskIdsJson.isBlank()
                ? List.of()
                : JSON.parseArray(taskIdsJson, String.class);
        String compSpecJson = row.get("composition_spec", String.class);
        JSONObject compSpec = compSpecJson == null || compSpecJson.isBlank()
                ? new JSONObject()
                : JSON.parseObject(compSpecJson);
        String internalPromptJson = row.get("internal_prompt_snapshot", String.class);
        JSONObject internalPrompt = internalPromptJson == null || internalPromptJson.isBlank()
                ? new JSONObject()
                : JSON.parseObject(internalPromptJson);
        return new JobRow(
                row.get("id", String.class),
                row.get("team_id", Long.class),
                row.get("user_id", Long.class),
                row.get("storage_id_snapshot", String.class),
                row.get("request_id", UUID.class),
                row.get("tool_key", String.class),
                row.get("status", String.class),
                Boolean.TRUE.equals(row.get("pause_at_checkpoints", Boolean.class)),
                row.get("audio_strategy", String.class),
                JSON.parseObject(row.get("inputs", String.class), CloneInput.class),
                row.get("analysis_task_id", String.class),
                anchorVal == null || anchorVal < 1 ? 1 : anchorVal,
                attemptVal == null ? 0 : attemptVal,
                taskIds == null ? List.of() : taskIds,
                compVerVal == null || compVerVal < 1 ? 1 : compVerVal,
                compSpec == null ? new JSONObject() : compSpec,
                row.get("blueprint_id", UUID.class),
                row.get("batch_id", UUID.class),
                row.get("template_id", UUID.class),
                internalPrompt == null ? new JSONObject() : internalPrompt,
                row.get("template_title", String.class),
                JSON.parseObject(row.get("analysis_summary", String.class), AnalysisSummary.class),
                JSON.parseObject(row.get("result_data", String.class), ResultData.class),
                row.get("progress", Integer.class),
                row.get("error_message", String.class),
                formatTime(row.get("created_at", OffsetDateTime.class)),
                formatTime(row.get("updated_at", OffsetDateTime.class)));
    }

    private ShotRow mapShotRow(Row row) {
        String overlayJson = row.get("overlay_data", String.class);
        JSONObject overlay = overlayJson == null || overlayJson.isBlank()
                ? new JSONObject()
                : JSON.parseObject(overlayJson);
        return new ShotRow(
                row.get("job_id", String.class),
                row.get("shot_index", Integer.class),
                row.get("start_ms", Integer.class),
                row.get("end_ms", Integer.class),
                row.get("duration_seconds", Integer.class),
                row.get("source_frame_key", String.class),
                row.get("source_clip_key", String.class),
                row.get("contact_sheet_key", String.class),
                overlay == null ? new JSONObject() : overlay,
                JSON.parseObject(row.get("script_data", String.class), ShotScriptData.class),
                row.get("frame_task_id", String.class),
                row.get("frame_storage_key", String.class),
                row.get("frame_attempt", Integer.class),
                row.get("video_task_id", String.class),
                row.get("video_storage_key", String.class),
                row.get("video_mode", String.class),
                row.get("video_attempt", Integer.class),
                row.get("status", String.class),
                row.get("error_message", String.class));
    }

    private static DatabaseClient.GenericExecuteSpec bindNullableString(
            DatabaseClient.GenericExecuteSpec spec, String name, String value) {
        return value == null ? spec.bindNull(name, String.class) : spec.bind(name, value);
    }

    private static String formatTime(OffsetDateTime time) {
        return time == null ? null : TIME_FORMATTER.format(time);
    }
}
