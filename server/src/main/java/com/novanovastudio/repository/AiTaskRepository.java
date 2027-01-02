package com.novanovastudio.repository;

import com.novanovastudio.entity.AiGenerationTask;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * @title        AiTaskRepository.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  响应式AI任务仓储
 * @createTime   2026-06-24 18:25:00
 */
@Repository
@RequiredArgsConstructor
public class AiTaskRepository {

    /** 数据库客户端 */
    private final DatabaseClient databaseClient;

    /**
     * 创建AI任务
     *
     * @param task AiGenerationTask AI任务
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> createTask(AiGenerationTask task) {
        // 创建任务时保存请求快照和初始结果空对象。
        DatabaseClient.GenericExecuteSpec specification = databaseClient.sql("""
                INSERT INTO ai_generation_tasks(id, trace_id, origin_request_id, user_id, task_type, model, provider, model_config_id, status, progress, request_data, result_data)
                VALUES (:id, :traceId, :originRequestId, :userId, :taskType, :model, :provider, :modelConfigId, :status, :progress, CAST(:requestData AS jsonb), CAST(:resultData AS jsonb))
                """)
                .bind("id", task.getId())
                .bind("userId", task.getUserId())
                .bind("taskType", task.getTaskType())
                .bind("model", task.getModel())
                .bind("provider", task.getProvider());
        specification = R2dbcBindings.bindNullable(specification, "traceId", task.getTraceId(), String.class);
        specification = R2dbcBindings.bindNullable(specification, "originRequestId", task.getOriginRequestId(), String.class);
        specification = task.getModelConfigId() == null
                ? specification.bindNull("modelConfigId", String.class)
                : specification.bind("modelConfigId", task.getModelConfigId());
        return specification
                .bind("status", task.getStatus())
                .bind("progress", task.getProgress())
                .bind("requestData", task.getRequestData())
                .bind("resultData", task.getResultData())
                .fetch()
                .rowsUpdated()
                .then();
    }

    /**
     * 按用户和任务ID查询任务
     *
     * @param userId Long 用户ID
     * @param taskId String 任务ID
     * @return Mono<AiGenerationTask> AI任务
     */
    public Mono<AiGenerationTask> getTask(Long userId, String taskId) {
        // 前端查询任务时限定用户ID，避免跨用户读取。
        return databaseClient.sql("""
                SELECT id, trace_id, origin_request_id, user_id, task_type, model, provider, model_config_id, status, progress, provider_request_sent, provider_task_id, request_data::text AS request_data, result_data::text AS result_data,
                       error_message, error_message_key, error_message_arguments::text AS error_message_arguments, started_at, completed_at, created_at, updated_at
                FROM ai_generation_tasks
                WHERE user_id = :userId AND id = :taskId AND NOT data_purged
                """)
                .bind("userId", userId)
                .bind("taskId", taskId)
                .map((row, metadata) -> RowMappers.aiTask(row))
                .one();
    }

    /**
     * 按任务ID查询任务
     *
     * @param taskId String 任务ID
     * @return Mono<AiGenerationTask> AI任务
     */
    public Mono<AiGenerationTask> getTaskById(String taskId) {
        // 异步执行线程按任务ID读取任务，不依赖请求上下文。
        return databaseClient.sql("""
                SELECT id, trace_id, origin_request_id, user_id, task_type, model, provider, model_config_id, status, progress, provider_request_sent, provider_task_id, request_data::text AS request_data, result_data::text AS result_data,
                       error_message, error_message_key, error_message_arguments::text AS error_message_arguments, started_at, completed_at, created_at, updated_at
                FROM ai_generation_tasks
                WHERE id = :taskId AND NOT data_purged
                """)
                .bind("taskId", taskId)
                .map((row, metadata) -> RowMappers.aiTask(row))
                .one();
    }

    /**
     * 查询用户任务列表
     *
     * @param userId Long 用户ID
     * @param statuses List<String> 状态筛选
     * @return Flux<AiGenerationTask> 任务列表
     */
    public Flux<AiGenerationTask> listTasks(Long userId, List<String> statuses) {
        // 基础查询限定用户ID。
        String sql = """
                SELECT id, trace_id, origin_request_id, user_id, task_type, model, provider, model_config_id, status, progress, provider_request_sent, provider_task_id, request_data::text AS request_data, result_data::text AS result_data,
                       error_message, error_message_key, error_message_arguments::text AS error_message_arguments, started_at, completed_at, created_at, updated_at
                FROM ai_generation_tasks
                WHERE user_id = :userId AND NOT data_purged
                """;
        if (statuses != null && !statuses.isEmpty()) {
            sql += " AND status IN (" + R2dbcBindings.namedPlaceholders("status", statuses.size()) + ")";
        }
        sql += " ORDER BY created_at DESC LIMIT 200";
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql(sql).bind("userId", userId);
        if (statuses != null && !statuses.isEmpty()) {
            spec = R2dbcBindings.bindList(spec, "status", statuses);
        }
        return spec.map((row, metadata) -> RowMappers.aiTask(row)).all();
    }

    /**
     * 更新任务字段
     *
     * @param taskId String 任务ID
     * @param values Map<String, Object> 更新字段
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> updateTask(String taskId, Map<String, Object> values) {
        if (values.isEmpty()) {
            return Mono.empty();
        }
        // 更新字段由服务层固定Map构造，避免外部输入控制列名。
        StringBuilder sql = new StringBuilder("UPDATE ai_generation_tasks SET updated_at = CURRENT_TIMESTAMP");
        values.keySet().forEach(column -> sql.append(", ").append(column).append(" = ").append("error_message_arguments".equals(column) ? "CAST(:error_message_arguments AS jsonb)" : ":" + column));
        sql.append(" WHERE id = :taskId AND NOT data_purged");
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql(sql.toString()).bind("taskId", taskId);
        for (Map.Entry<String, Object> entry : values.entrySet()) {
            spec = bindDynamicValue(spec, entry.getKey(), entry.getValue());
        }
        return spec.fetch().rowsUpdated().then();
    }

    /**
     * 更新任务请求快照JSON。
     *
     * @param taskId String 任务ID
     * @param requestData String 请求快照JSON
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> updateTaskRequestData(String taskId, String requestData) {
        return databaseClient.sql("""
                UPDATE ai_generation_tasks
                SET request_data = CAST(:requestData AS jsonb), updated_at = CURRENT_TIMESTAMP
                WHERE id = :taskId AND NOT data_purged
                """)
                .bind("taskId", taskId)
                .bind("requestData", requestData)
                .fetch()
                .rowsUpdated()
                .then();
    }

    /**
     * 更新任务JSON结果字段
     *
     * @param taskId String 任务ID
     * @param values Map<String, Object> 普通字段
     * @param resultData String 结果JSON
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> updateTaskJson(String taskId, Map<String, Object> values, String resultData) {
        // 更新字段由服务层固定Map构造，resultData单独按jsonb写入。
        StringBuilder sql = new StringBuilder("UPDATE ai_generation_tasks SET updated_at = CURRENT_TIMESTAMP");
        values.keySet().forEach(column -> sql.append(", ").append(column).append(" = ").append("error_message_arguments".equals(column) ? "CAST(:error_message_arguments AS jsonb)" : ":" + column));
        if (resultData != null) {
            sql.append(", result_data = CAST(:resultData AS jsonb)");
        }
        sql.append(" WHERE id = :taskId AND NOT data_purged");
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql(sql.toString()).bind("taskId", taskId);
        for (Map.Entry<String, Object> entry : values.entrySet()) {
            spec = bindDynamicValue(spec, entry.getKey(), entry.getValue());
        }
        if (resultData != null) {
            spec = spec.bind("resultData", resultData);
        }
        return spec.fetch().rowsUpdated().then();
    }

    /**
     * 仅更新未结束任务。
     *
     * @param taskId String 任务ID
     * @param values Map<String, Object> 普通字段
     * @param resultData String 结果JSON
     * @return Mono<Boolean> 是否成功更新未结束任务
     */
    public Mono<Boolean> updateTaskIfNotTerminal(String taskId, Map<String, Object> values, String resultData) {
        // 未结束状态条件由数据库保证，避免多个消费者并发更新时覆盖已结束任务。
        StringBuilder sql = new StringBuilder("UPDATE ai_generation_tasks SET updated_at = CURRENT_TIMESTAMP");
        values.keySet().forEach(column -> sql.append(", ").append(column).append(" = ").append("error_message_arguments".equals(column) ? "CAST(:error_message_arguments AS jsonb)" : ":" + column));
        if (resultData != null) {
            sql.append(", result_data = CAST(:resultData AS jsonb)");
        }
        sql.append(" WHERE id = :taskId AND NOT data_purged AND status IN ('pending', 'running')");
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql(sql.toString()).bind("taskId", taskId);
        for (Map.Entry<String, Object> entry : values.entrySet()) {
            spec = bindDynamicValue(spec, entry.getKey(), entry.getValue());
        }
        if (resultData != null) {
            spec = spec.bind("resultData", resultData);
        }
        return spec.fetch().rowsUpdated().map(rows -> rows > 0);
    }

    /**
     * 查询需要启动恢复的未完成任务ID
     *
     * @param runningRecoverBefore OffsetDateTime 运行中任务恢复阈值
     * @return Flux<String> 任务ID列表
     */
    public Flux<String> listRecoverableTaskIds(OffsetDateTime runningRecoverBefore) {
        // pending任务直接恢复，running任务超过阈值后恢复，避免重启时误伤正在执行的任务。
        return databaseClient.sql("""
                SELECT id
                FROM ai_generation_tasks
                WHERE status = 'pending'
                   OR (status = 'running' AND updated_at < :runningRecoverBefore)
                ORDER BY created_at ASC, id ASC
                LIMIT 500
                """)
                .bind("runningRecoverBefore", runningRecoverBefore)
                .map((row, metadata) -> row.get("id", String.class))
                .all();
    }

    /**
     * 查询需要启动恢复的未完成任务。
     *
     * @param runningRecoverBefore OffsetDateTime 运行中任务恢复阈值
     * @return Flux<AiGenerationTask> 需要恢复的任务流
     */
    public Flux<AiGenerationTask> listRecoverableTasks(OffsetDateTime runningRecoverBefore) {
        // 恢复时需要保留模型配置ID，才能返回对应的模型并发队列。
        return databaseClient.sql("""
                SELECT id, trace_id, origin_request_id, user_id, task_type, model, provider, model_config_id, status, progress, provider_request_sent, provider_task_id, request_data::text AS request_data, result_data::text AS result_data,
                       error_message, error_message_key, error_message_arguments::text AS error_message_arguments, started_at, completed_at, created_at, updated_at
                FROM ai_generation_tasks
                WHERE NOT data_purged AND (status = 'pending'
                   OR (status = 'running' AND updated_at < :runningRecoverBefore))
                ORDER BY created_at ASC, id ASC
                LIMIT 500
                """)
                .bind("runningRecoverBefore", runningRecoverBefore)
                .map((row, metadata) -> RowMappers.aiTask(row))
                .all();
    }

    /**
     * 查询所有未终态任务（pending / running），用于结合分布式锁恢复失联任务。
     *
     * @return Flux<AiGenerationTask> 未终态任务流
     */
    public Flux<AiGenerationTask> listUnfinishedTasks() {
        return databaseClient.sql("""
                SELECT id, trace_id, origin_request_id, user_id, task_type, model, provider, model_config_id, status, progress, provider_request_sent, provider_task_id, request_data::text AS request_data, result_data::text AS result_data,
                       error_message, error_message_key, error_message_arguments::text AS error_message_arguments, started_at, completed_at, created_at, updated_at
                FROM ai_generation_tasks
                WHERE NOT data_purged AND status IN ('pending', 'running')
                ORDER BY created_at ASC, id ASC
                LIMIT 500
                """)
                .map((row, metadata) -> RowMappers.aiTask(row))
                .all();
    }

    /**
     * 把已记录供应商任务号的失败任务重新打开为等待状态，保留上游任务号。
     *
     * @param userId Long 任务所属用户
     * @param taskId String 站内任务ID
     * @return Mono<Boolean> 是否成功从失败状态重新打开
     */
    public Mono<Boolean> reopenFailedTask(Long userId, String taskId) {
        return databaseClient.sql("""
                UPDATE ai_generation_tasks
                SET status = 'pending', error_message = '', error_message_key = '', error_message_arguments = '[]'::jsonb,
                    completed_at = NULL, updated_at = CURRENT_TIMESTAMP
                WHERE id = :taskId AND user_id = :userId AND NOT data_purged AND status = 'failed'
                  AND provider_task_id IS NOT NULL AND btrim(provider_task_id) <> ''
                """)
                .bind("taskId", taskId)
                .bind("userId", userId)
                .fetch()
                .rowsUpdated()
                .map(rows -> rows > 0);
    }

    /**
     * 持久化供应商返回的异步任务ID，供服务重启后恢复轮询。
     *
     * @param taskId String 站内任务ID
     * @param providerTaskId String 供应商异步任务ID
     * @return Mono<Void> 更新结果
     */
    public Mono<Void> saveProviderTaskId(String taskId, String providerTaskId) {
        return databaseClient.sql("""
                UPDATE ai_generation_tasks
                SET provider_task_id = :providerTaskId, updated_at = CURRENT_TIMESTAMP
                WHERE id = :taskId AND NOT data_purged AND status IN ('pending', 'running')
                """)
                .bind("taskId", taskId)
                .bind("providerTaskId", providerTaskId)
                .fetch()
                .rowsUpdated()
                .then();
    }

    /**
     * 将单个未发往供应商的失联运行中任务重置为等待状态。
     *
     * @param taskId String 任务ID
     * @return Mono<Boolean> 是否重置成功
     */
    public Mono<Boolean> resetRunningTaskToPending(String taskId) {
        return databaseClient.sql("""
                UPDATE ai_generation_tasks
                SET status = 'pending', progress = 0, error_message = '', error_message_key = '', error_message_arguments = '[]'::jsonb, started_at = NULL,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = :taskId AND NOT data_purged AND status = 'running' AND NOT provider_request_sent
                """)
                .bind("taskId", taskId)
                .fetch()
                .rowsUpdated()
                .map(rows -> rows > 0);
    }

    /**
     * 将超时运行中任务恢复为等待状态
     *
     * @param runningRecoverBefore OffsetDateTime 运行中任务恢复阈值
     * @return Mono<Void> 恢复结果
     */
    public Mono<Void> recoverTimeoutRunningTasks(OffsetDateTime runningRecoverBefore) {
        // 只恢复超时running任务，pending任务保持原状态等待消费。
        return databaseClient.sql("""
                UPDATE ai_generation_tasks
                SET status = 'pending', progress = 0, error_message = '', error_message_key = '', error_message_arguments = '[]'::jsonb, started_at = NULL,
                    updated_at = CURRENT_TIMESTAMP
                WHERE status = 'running' AND updated_at < :runningRecoverBefore AND NOT provider_request_sent
                """)
                .bind("runningRecoverBefore", runningRecoverBefore)
                .fetch()
                .rowsUpdated()
                .then();
    }

    /**
     * 条件切换任务为运行中
     *
     * @param taskId String 任务ID
     * @return Mono<Boolean> 是否切换成功
     */
    public Mono<Boolean> markTaskRunningIfExecutable(String taskId) {
        // 只有pending或running任务允许进入执行，终态任务不会被重复拉起；恢复轮询时保留已有进度。
        return databaseClient.sql("""
                UPDATE ai_generation_tasks
                SET status = 'running',
                    progress = CASE WHEN status = 'running' AND COALESCE(progress, 0) > 5 THEN progress ELSE 5 END,
                    error_message = '', error_message_key = '', error_message_arguments = '[]'::jsonb,
                    started_at = COALESCE(started_at, CURRENT_TIMESTAMP),
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = :taskId AND NOT data_purged AND status IN ('pending', 'running')
                """)
                .bind("taskId", taskId)
                .fetch()
                .rowsUpdated()
                .map(rows -> rows > 0);
    }

    /**
     * 判断模型配置是否仍被未完成任务使用。
     *
     * @param modelConfigId String 模型配置业务ID
     * @return Mono<Boolean> true表示存在等待或运行中的任务
     */
    public Mono<Boolean> existsExecutableTasksByModelConfig(String modelConfigId) {
        return databaseClient.sql("""
                SELECT EXISTS(
                    SELECT 1
                    FROM ai_generation_tasks
                    WHERE model_config_id = :modelConfigId
                      AND status IN ('pending', 'running')
                ) AS has_executable_tasks
                """)
                .bind("modelConfigId", modelConfigId)
                .map((row, metadata) -> Boolean.TRUE.equals(row.get("has_executable_tasks", Boolean.class)))
                .one();
    }

    /**
     * 绑定动态字段值
     *
     * @param spec GenericExecuteSpec SQL执行规格
     * @param name String 参数名
     * @param value Object 参数值
     * @return GenericExecuteSpec 绑定后的执行规格
     */
    private DatabaseClient.GenericExecuteSpec bindDynamicValue(DatabaseClient.GenericExecuteSpec spec, String name, Object value) {
        // 动态更新字段需要兼容空值和常见时间、数字、字符串类型。
        if (value == null) {
            return spec.bindNull(name, Object.class);
        }
        return spec.bind(name, value);
    }

    /**
     * 标记图片或视频生成请求已经发往供应商。
     *
     * @param taskId String 任务ID
     * @return Mono<Boolean> 是否从尚未发出变为已发出
     */
    public Mono<Boolean> markProviderRequestSent(String taskId) {
        return databaseClient.sql("""
                UPDATE ai_generation_tasks
                SET provider_request_sent = TRUE, updated_at = CURRENT_TIMESTAMP
                WHERE id = :taskId AND NOT data_purged AND NOT provider_request_sent AND status IN ('pending', 'running')
                """)
                .bind("taskId", taskId)
                .fetch()
                .rowsUpdated()
                .map(rows -> rows > 0);
    }

    /**
     * 查询未结束且已经发往供应商的图片、视频或音频任务。
     *
     * @param taskIds List<String> 任务ID
     * @return Mono<Boolean> 是否存在已发送请求的任务
     */
    public Mono<Boolean> hasSubmittedMediaTask(List<String> taskIds) {
        if (taskIds == null || taskIds.isEmpty()) {
            return Mono.just(false);
        }
        String sql = """
                SELECT EXISTS(
                    SELECT 1
                    FROM ai_generation_tasks
                    WHERE id IN (%s)
                      AND task_type IN ('image', 'video', 'audio')
                      AND provider_request_sent
                      AND status IN ('pending', 'running')
                      AND NOT data_purged
                ) AS submitted
                """.formatted(R2dbcBindings.namedPlaceholders("taskId", taskIds.size()));
        return R2dbcBindings.bindList(databaseClient.sql(sql), "taskId", taskIds)
                .map((row, metadata) -> Boolean.TRUE.equals(row.get("submitted", Boolean.class)))
                .one()
                .defaultIfEmpty(false);
    }

    /**
     * 取消仍在执行的任务。请求已发出时，只有确认放弃退款才允许取消。
     *
     * @param taskId String 任务ID
     * @param values Map<String, Object> 终态字段
     * @param forfeitRefund boolean 是否允许取消已发送的请求且不退款
     * @return Mono<Boolean> 被取消任务的请求是否已发出；没有更新时为空
     */
    public Mono<Boolean> cancelActiveTask(String taskId, Map<String, Object> values, boolean forfeitRefund) {
        StringBuilder sql = new StringBuilder("UPDATE ai_generation_tasks SET updated_at = CURRENT_TIMESTAMP");
        values.keySet().forEach(column -> sql.append(", ").append(column).append(" = ").append("error_message_arguments".equals(column) ? "CAST(:error_message_arguments AS jsonb)" : ":" + column));
        sql.append(" WHERE id = :taskId AND NOT data_purged AND status IN ('pending', 'running')");
        if (!forfeitRefund) {
            sql.append(" AND NOT provider_request_sent");
        }
        sql.append(" RETURNING provider_request_sent");
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql(sql.toString()).bind("taskId", taskId);
        for (Map.Entry<String, Object> entry : values.entrySet()) {
            spec = bindDynamicValue(spec, entry.getKey(), entry.getValue());
        }
        return spec.map((row, metadata) -> Boolean.TRUE.equals(row.get("provider_request_sent", Boolean.class))).one();
    }
}
