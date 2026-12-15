package com.novanovastudio.repository;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.dto.EcommerceDtos.*;
import java.time.OffsetDateTime;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 商品套图方案和尝试记录。归属条件贯穿所有读写。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-15 00:38
 */
@Repository
@RequiredArgsConstructor
public class EcommerceImageSetRepository {
    private final DatabaseClient database;

    /** 由当前登录上下文计算的归属。 */
    public record Owner(long teamId, long userId) {}

    /** 仅包含任务索引，任务详情从通用服务获取。 */
    public record AttemptRow(int position, int attempt, UUID requestId, String whiteKey, String taskId) {}

    /**
     * 保留首次创建的方案，重复请求不得重写输入。
     * @param owner 当前团队及用户
     * @param start 方案标识和快照
     * @return 新建行数
     */
    public Mono<Long> insert(Owner owner, StartSet start) {
        return database.sql("""
                INSERT INTO ecommerce_image_sets(set_id,team_id,user_id,plan)
                VALUES(:id,:team,:owner,CAST(:plan AS jsonb)) ON CONFLICT(set_id) DO NOTHING
                """).bind("id", start.setId()).bind("team", owner.teamId()).bind("owner", owner.userId())
                .bind("plan", JSON.toJSONString(start.plan())).fetch().rowsUpdated();
    }

    /**
     * 读取不可变方案与当前确认状态。
     * @param owner 当前团队及用户
     * @param id 套图标识
     * @return 所属方案
     */
    public Mono<SetRecord> find(Owner owner, UUID id) {
        return database.sql("""
                SELECT plan::text AS plan,selected_attempt,stopped FROM ecommerce_image_sets
                WHERE set_id=:id AND team_id=:team AND user_id=:owner
                """).bind("id",id).bind("team",owner.teamId()).bind("owner",owner.userId())
                .map((row,metadata) -> new SetRecord(id, JSON.parseObject(row.get("plan",String.class), SetPlan.class),
                        row.get("selected_attempt",Integer.class),row.get("stopped",Boolean.class))).one();
    }

    /**
     * 按创建时间和唯一标识倒序分页，仅加载当前页。
     * @param owner 当前团队及用户
     * @param filter 状态筛选，空串表示全部
     * @param offset 跳过的记录数
     * @return 当前页摘要
     */
    public Flux<SetSummary> list(Owner owner, String filter, long offset) {
        return database.sql("""
                SELECT set_id, name, total, created_at, stopped, status, completed
                FROM ecommerce_image_set_progress WHERE team_id=:team AND user_id=:owner
                AND (:filter='' OR status=:filter OR (:filter='running' AND status IN ('pending','running')))
                ORDER BY created_at DESC,set_id DESC LIMIT 20 OFFSET :offset
                """).bind("team",owner.teamId()).bind("owner",owner.userId())
                .bind("filter",filter).bind("offset",offset)
                .map((row,metadata) -> new SetSummary(row.get("set_id",UUID.class),row.get("name",String.class),
                        row.get("total",Integer.class),row.get("created_at",OffsetDateTime.class).toString(),row.get("stopped",Boolean.class),
                        row.get("status",String.class),row.get("completed",Integer.class))).all();
    }

    /**
     * 统计筛选结果总数及当前工具进行中的数量，便于筛选时仍能更新进度。
     * @param owner 当前团队及用户
     * @param filter 状态筛选，空串表示全部
     * @return 不含作品内容的统计
     */
    public Mono<Works<SetSummary>> counts(Owner owner, String filter) {
        return database.sql("""
                SELECT count(*) FILTER (WHERE (:filter='' OR status=:filter OR (:filter='running' AND status IN ('pending','running')))) AS total,
                       count(*) FILTER (WHERE status IN ('pending','running')) AS active
                FROM ecommerce_image_set_progress WHERE team_id=:team AND user_id=:owner
                """).bind("team",owner.teamId()).bind("owner",owner.userId()).bind("filter",filter)
                .map((row, metadata) -> new Works<SetSummary>(java.util.List.of(), row.get("total",Long.class),
                        row.get("active",Long.class))).one();
    }

    /**
     * 读取所有尝试，已清理的任务只返回尝试序号。
     * @param owner 当前团队及用户
     * @param id 套图标识
     * @return 按位置与尝试序号排列的分项
     */
    public Flux<AttemptRow> attempts(Owner owner, UUID id) {
        return database.sql("""
                SELECT a.position,a.attempt,a.request_id,a.white_key,t.id AS task_id
                FROM ecommerce_image_sets s JOIN ecommerce_image_set_attempts a USING(set_id)
                LEFT JOIN ai_generation_tasks t ON t.id=a.task_id AND t.team_id=s.team_id AND t.user_id=s.user_id AND NOT t.data_purged
                WHERE s.set_id=:id AND s.team_id=:team AND s.user_id=:owner ORDER BY a.position,a.attempt
                """).bind("id",id).bind("team",owner.teamId()).bind("owner",owner.userId())
                .map((row,metadata) -> new AttemptRow(row.get("position",Integer.class),row.get("attempt",Integer.class),
                        row.get("request_id",UUID.class),row.get("white_key",String.class),row.get("task_id",String.class))).all();
    }

    /**
     * 生成任务和扣费在同一个事务内绑定。锁定父记录，防止确认或停止与分项提交交错。
     * @param owner 当前团队及用户
     * @param request 本次尝试
     * @param record 受理时校验的方案
     * @param taskId 模型任务标识，本地白底为 null
     * @return 实际写入行数
     */
    public Mono<Long> bind(Owner owner, SubmitItem request, SetRecord record, String taskId) {
        var sql = database.sql("""
                WITH parent AS (
                    SELECT set_id FROM ecommerce_image_sets
                    WHERE set_id=:id AND team_id=:team AND user_id=:owner AND NOT stopped
                    AND COALESCE(selected_attempt,0)=:selected FOR UPDATE
                )
                INSERT INTO ecommerce_image_set_attempts(set_id,position,attempt,request_id,task_id,white_key)
                SELECT p.set_id,:position,:attempt,:request,:task,:white FROM parent p
                JOIN ecommerce_tools c ON c.tool_key='imageSet' AND c.version=:version
                """).bind("id",request.setId()).bind("team",owner.teamId()).bind("owner",owner.userId())
                .bind("position",request.position()).bind("attempt",request.attempt()).bind("request",request.requestId())
                .bind("selected",record.selectedAttempt() == null ? 0 : record.selectedAttempt())
                .bind("version",record.plan().input().version());
        sql = taskId == null ? sql.bindNull("task",String.class) : sql.bind("task",taskId);
        sql = request.whiteKey() == null ? sql.bindNull("white",String.class) : sql.bind("white",request.whiteKey());
        return sql.fetch().rowsUpdated();
    }

    /**
     * 确认一次后只允许重复选择同一版本。
     * @param owner 当前团队及用户
     * @param choice 已检查成功的主视觉
     * @return 匹配行数
     */
    public Mono<Long> choose(Owner owner, ChooseMain choice) {
        return database.sql("""
                UPDATE ecommerce_image_sets SET selected_attempt=:attempt
                WHERE set_id=:id AND team_id=:team AND user_id=:owner AND NOT stopped
                AND (selected_attempt IS NULL OR selected_attempt=:attempt)
                """).bind("id",choice.setId()).bind("team",owner.teamId()).bind("owner",owner.userId())
                .bind("attempt",choice.attempt()).fetch().rowsUpdated();
    }

    /**
     * 关闭后续分项提交，不修改模型任务状态。
     * @param owner 当前团队及用户
     * @param id 套图标识
     * @return 匹配行数
     */
    public Mono<Long> stop(Owner owner, UUID id) {
        return database.sql("""
                UPDATE ecommerce_image_sets SET stopped=true WHERE set_id=:id AND team_id=:team AND user_id=:owner
                """).bind("id",id).bind("team",owner.teamId()).bind("owner",owner.userId()).fetch().rowsUpdated();
    }
}
