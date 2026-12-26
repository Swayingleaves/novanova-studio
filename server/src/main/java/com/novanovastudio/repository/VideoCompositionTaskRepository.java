package com.novanovastudio.repository;

import com.novanovastudio.entity.VideoCompositionTask;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import reactor.core.publisher.Mono;

/**
 * 分镜导出与历史视频合成任务数据访问仓储。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-08-11 00:00
 */
@Repository
@RequiredArgsConstructor
public class VideoCompositionTaskRepository {

    /** 数据库客户端 */
    private final DatabaseClient databaseClient;

    /**
     * 创建任务记录。
     *
     * @param task VideoCompositionTask 待保存任务
     * @return Mono<Void> 保存结果
     */
    public Mono<Void> createTask(VideoCompositionTask task) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                INSERT INTO video_composition_tasks(id, user_id, status, progress, source_storage_keys, task_type, project_id, input_snapshot, result_data, error_message)
                VALUES (:id, :userId, :status, :progress, CAST(:sourceStorageKeys AS jsonb), :taskType, :projectId, CAST(:inputSnapshot AS jsonb), CAST(:resultData AS jsonb), :errorMessage)
                """)
                .bind("id", task.getId())
                .bind("userId", task.getUserId())
                .bind("status", task.getStatus())
                .bind("progress", task.getProgress())
                .bind("sourceStorageKeys", task.getSourceStorageKeys())
                .bind("taskType", task.getTaskType() == null ? "canvasComposition" : task.getTaskType())
                .bind("inputSnapshot", task.getInputSnapshot() == null ? "{}" : task.getInputSnapshot())
                .bind("resultData", task.getResultData())
                .bind("errorMessage", task.getErrorMessage() == null ? "" : task.getErrorMessage());
        spec = task.getProjectId() == null ? spec.bindNull("projectId", String.class) : spec.bind("projectId", task.getProjectId());
        return spec.fetch()
                .rowsUpdated()
                .then();
    }

    /**
     * 原子创建已完成的浏览器端分镜成片记录。
     *
     * @param task VideoCompositionTask 已完成的成片任务记录
     * @return Mono<Void> 保存结果
     */
    public Mono<Void> createCompletedStoryboardExport(VideoCompositionTask task) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                INSERT INTO video_composition_tasks(
                    id, user_id, status, progress, source_storage_keys, task_type, project_id,
                    input_snapshot, result_data, error_message, started_at, completed_at
                )
                VALUES (
                    :id, :userId, 'succeeded', 100, '[]'::jsonb, 'storyboardExport', :projectId,
                    CAST(:inputSnapshot AS jsonb), CAST(:resultData AS jsonb), '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
                )
                """)
                .bind("id", task.getId())
                .bind("userId", task.getUserId())
                .bind("inputSnapshot", task.getInputSnapshot() == null ? "{}" : task.getInputSnapshot())
                .bind("resultData", task.getResultData() == null ? "{}" : task.getResultData());
        spec = task.getProjectId() == null ? spec.bindNull("projectId", String.class) : spec.bind("projectId", task.getProjectId());
        return spec.fetch()
                .rowsUpdated()
                .then();
    }

    /**
     * 按用户和任务ID查询任务。
     *
     * @param userId Long 用户ID
     * @param taskId String 任务ID
     * @return Mono<VideoCompositionTask> 任务数据
     */
    public Mono<VideoCompositionTask> getTask(Long userId, String taskId) {
        return queryTask("WHERE user_id = :userId AND id = :taskId")
                .bind("userId", userId)
                .bind("taskId", taskId)
                .map((row, metadata) -> RowMappers.videoCompositionTask(row))
                .one();
    }

    /**
     * 查询当前用户在项目下最近已保存的分镜成片记录（按分集隔离，未传分集时查询全集记录）。
     *
     * @param userId 当前用户标识
     * @param projectId 漫剧项目标识
     * @param episodeId 分集标识，为空或 "all" 时匹配全集成片
     * @return 最近已完成的成片记录
     */
    public Mono<VideoCompositionTask> getLatestStoryboardExport(Long userId, String projectId, String episodeId) {
        boolean hasEpisode = episodeId != null && !episodeId.isBlank() && !"all".equals(episodeId);
        if (hasEpisode) {
            return queryTask("""
                    WHERE user_id = :userId AND project_id = :projectId AND task_type = 'storyboardExport'
                      AND status = 'succeeded' AND input_snapshot->>'episodeId' = :episodeId
                    ORDER BY created_at DESC, id DESC LIMIT 1
                    """)
                    .bind("userId", userId)
                    .bind("projectId", projectId)
                    .bind("episodeId", episodeId.trim())
                    .map((row, metadata) -> RowMappers.videoCompositionTask(row))
                    .one();
        }
        return queryTask("""
                WHERE user_id = :userId AND project_id = :projectId AND task_type = 'storyboardExport'
                  AND status = 'succeeded' AND COALESCE(input_snapshot->>'episodeId', '') = ''
                ORDER BY created_at DESC, id DESC LIMIT 1
                """)
                .bind("userId", userId)
                .bind("projectId", projectId)
                .map((row, metadata) -> RowMappers.videoCompositionTask(row))
                .one();
    }

    /**
     * 将待浏览器端合成的分镜导出任务更新为已完成。
     *
     * @param userId Long 用户ID
     * @param taskId String 任务ID
     * @param resultData String 成片元数据JSON
     * @return Mono<Boolean> 是否更新成功
     */
    public Mono<Boolean> completeStoryboardExport(Long userId, String taskId, String resultData) {
        return databaseClient.sql("""
                UPDATE video_composition_tasks
                SET status = 'succeeded', progress = 100, result_data = CAST(:resultData AS jsonb),
                    error_message = '', error_message_key = '', error_message_arguments = '[]'::jsonb,
                    completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
                WHERE user_id = :userId AND id = :taskId AND task_type = 'storyboardExport'
                  AND status IN ('pending', 'pendingBrowserExport', 'running')
                """)
                .bind("userId", userId)
                .bind("taskId", taskId)
                .bind("resultData", resultData == null ? "{}" : resultData)
                .fetch()
                .rowsUpdated()
                .map(count -> count != null && count > 0);
    }

    /**
     * 取消尚未完成的任务。
     *
     * @param userId Long 用户ID
     * @param taskId String 任务ID
     * @return Mono<Boolean> 是否成功取消任务
     */
    public Mono<Boolean> cancelTask(Long userId, String taskId) {
        return databaseClient.sql("""
                UPDATE video_composition_tasks
                SET status = 'canceled', progress = 100, error_message = '任务已取消', error_message_key = 'system.taskCanceled', error_message_arguments = '[]'::jsonb, completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
                WHERE user_id = :userId AND id = :taskId AND status IN ('pending', 'pendingBrowserExport', 'running')
                """)
                .bind("userId", userId)
                .bind("taskId", taskId)
                .fetch()
                .rowsUpdated()
                .map(count -> count != null && count > 0);
    }

    /**
     * 组装任务查询SQL。
     *
     * @param condition String 查询条件
     * @return DatabaseClient.GenericExecuteSpec 查询规格
     */
    private DatabaseClient.GenericExecuteSpec queryTask(String condition) {
        return databaseClient.sql("""
                SELECT id, user_id, status, progress, source_storage_keys::text AS source_storage_keys, task_type, project_id,
                       input_snapshot::text AS input_snapshot, result_data::text AS result_data,
                       error_message, error_message_key, error_message_arguments::text AS error_message_arguments, started_at, completed_at, created_at, updated_at
                FROM video_composition_tasks
                """ + condition);
    }
}
