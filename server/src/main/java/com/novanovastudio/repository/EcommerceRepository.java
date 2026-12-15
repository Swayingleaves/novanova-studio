package com.novanovastudio.repository;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.dto.EcommerceDtos.*;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 电商工具配置和运行记录。
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-14 10:00
 */
@Repository
@RequiredArgsConstructor
public class EcommerceRepository {
    private final DatabaseClient database;

    /**
     * 读取指定工具。
     * @param key 工具标识
     * @return 配置与版本
     */
    public Mono<Tool> tool(String key) {
        return database.sql("SELECT version, settings::text AS settings FROM ecommerce_tools WHERE tool_key=:key").bind("key", key)
                .map((row, metadata) -> new Tool(key, row.get("version", Long.class),
                        JSON.parseObject(row.get("settings", String.class), Settings.class))).one();
    }

    /**
     * 按当前版本发布。
     * @param tool 管理员提交的配置
     * @return 更新后的版本
     */
    public Mono<Long> publish(Tool tool) {
        return database.sql("""
                UPDATE ecommerce_tools SET version=version+1, settings=CAST(:settings AS jsonb), updated_at=now()
                WHERE tool_key=:key AND version=:version RETURNING version
                """).bind("key", tool.toolKey()).bind("settings", JSON.toJSONString(tool.settings())).bind("version", tool.version())
                .map((row, metadata) -> row.get("version", Long.class)).one();
    }

    /**
     * 在扣费事务中写入运行记录，重复提交时由唯一约束中止第二次扣费。
     * @param submission 图片提交
     * @param taskId 已写库的任务标识
     * @return 写入行数
     */
    public Mono<Long> insert(Submission submission, String taskId) {
        return database.sql("""
                INSERT INTO ecommerce_runs(team_id,user_id,request_id,tool_key,task_id,inputs)
                SELECT t.team_id,t.user_id,:requestId,c.tool_key,t.id,CAST(:inputs AS jsonb)
                FROM ai_generation_tasks t JOIN ecommerce_tools c ON c.tool_key=:key
                WHERE t.id=:taskId AND c.version=:version
                """).bind("key", submission.input().toolKey()).bind("requestId", submission.requestId()).bind("inputs", JSON.toJSONString(submission.input()))
                .bind("taskId", taskId).bind("version", submission.input().version()).fetch().rowsUpdated();
    }

    /**
     * 查询已接收的提交。
     * @param teamId 当前团队
     * @param userId 当前用户
     * @param requestId 本次提交标识
     * @return 原任务标识
     */
    public Mono<String> existing(long teamId, long userId, UUID requestId) {
        return database.sql("""
                SELECT task_id FROM ecommerce_runs WHERE team_id=:team AND user_id=:owner AND request_id=:request
                """).bind("team", teamId).bind("owner", userId).bind("request", requestId)
                .map((row, metadata) -> row.get("task_id", String.class)).one();
    }

    /** 运行记录的公开快照。 */
    public record Snapshot(String taskId, Input input) {}

    /**
     * 按创建时间和唯一标识倒序分页，仅加载当前页。
     * @param teamId 当前团队
     * @param userId 当前用户
     * @param key 指定工具，空串查询全部
     * @param filter 状态筛选，空串表示全部
     * @param offset 跳过的记录数
     * @return 当前页摘要
     */
    public Flux<Snapshot> history(long teamId, long userId, String key, String filter, long offset) {
        return database.sql("""
                SELECT r.task_id, r.inputs::text AS inputs FROM ecommerce_runs r
                JOIN ai_generation_tasks t ON t.id=r.task_id AND NOT t.data_purged AND t.task_type='image'
                WHERE r.team_id=:team AND r.user_id=:owner AND (:key='' OR r.tool_key=:key)
                AND (:filter='' OR t.status=:filter OR (:filter='running' AND t.status IN ('pending','running')))
                ORDER BY r.created_at DESC,r.request_id DESC LIMIT 20 OFFSET :offset
                """).bind("key", key).bind("team", teamId).bind("owner", userId)
                .bind("filter",filter).bind("offset",offset)
                .map((row, metadata) -> new Snapshot(row.get("task_id", String.class),
                        JSON.parseObject(row.get("inputs", String.class), Input.class))).all();
    }

    /**
     * 统计筛选结果总数及当前工具进行中的数量，便于筛选时仍能更新进度。
     * @param teamId 当前团队
     * @param userId 当前用户
     * @param key 指定工具，空串查询全部
     * @param filter 状态筛选，空串表示全部
     * @return 不含作品内容的统计
     */
    public Mono<Works<Run>> counts(long teamId, long userId, String key, String filter) {
        return database.sql("""
                SELECT count(*) FILTER (WHERE (:filter='' OR t.status=:filter OR (:filter='running' AND t.status IN ('pending','running')))) AS total,
                       count(*) FILTER (WHERE t.status IN ('pending','running')) AS active
                FROM ecommerce_runs r
                JOIN ai_generation_tasks t ON t.id=r.task_id AND NOT t.data_purged AND t.task_type='image'
                WHERE r.team_id=:team AND r.user_id=:owner AND (:key='' OR r.tool_key=:key)
                """).bind("key", key).bind("team", teamId).bind("owner", userId).bind("filter",filter)
                .map((row, metadata) -> new Works<Run>(java.util.List.of(), row.get("total",Long.class),
                        row.get("active",Long.class))).one();
    }

    /**
     * 查询所在空间内本人的商品资料。
     * @param teamId 团队标识
     * @param userId 所有者
     * @return 商品资料
     */
    public Flux<Product> products(long teamId, long userId) {
        return database.sql("""
                SELECT product_id,version,profile::text AS profile FROM ecommerce_products
                WHERE team_id=:team AND user_id=:owner ORDER BY updated_at DESC,product_id DESC
                """).bind("team", teamId).bind("owner", userId)
                .map((row, metadata) -> new Product(row.get("product_id", UUID.class), row.get("version", Long.class),
                        JSON.parseObject(row.get("profile", String.class), Profile.class))).all();
    }

    /**
     * 新建或按归属和版本更新商品。
     * @param teamId 团队标识
     * @param userId 所有者
     * @param product 已分配标识的商品资料
     * @return 写入后的版本
     */
    public Mono<Product> saveProduct(long teamId, long userId, Product product) {
        var query = database.sql(product.version() == 0 ? """
                INSERT INTO ecommerce_products(product_id,team_id,user_id,profile)
                VALUES(:id,:team,:owner,CAST(:profile AS jsonb)) RETURNING version
                """ : """
                UPDATE ecommerce_products SET profile=CAST(:profile AS jsonb), version=version+1,updated_at=now()
                WHERE product_id=:id AND team_id=:team AND user_id=:owner AND version=:version RETURNING version
                """);
        if (product.version() > 0) query = query.bind("version", product.version());
        return query.bind("id", product.productId()).bind("team", teamId).bind("owner", userId)
                .bind("profile", JSON.toJSONString(product.profile()))
                .map((row, metadata) -> new Product(product.productId(), row.get("version", Long.class), product.profile())).one();
    }

    /**
     * 删除指定版本的个人档案，保留历史快照。
     * @param teamId 团队标识
     * @param userId 所有者
     * @param request 商品标识和版本
     * @return 删除行数
     */
    public Mono<Long> deleteProduct(long teamId, long userId, DeleteProduct request) {
        return database.sql("""
                DELETE FROM ecommerce_products WHERE product_id=:id AND team_id=:team AND user_id=:owner AND version=:version
                """).bind("id", request.productId()).bind("team", teamId).bind("owner", userId)
                .bind("version", request.version()).fetch().rowsUpdated();
    }

    /**
     * 按最近编辑顺序列出个人海报。
     * @param teamId 当前团队
     * @param userId 当前用户
     * @return 不含文档正文的草稿列表
     */
    public Flux<PosterSummary> posterDrafts(long teamId, long userId) {
        return database.sql("""
                SELECT draft_id,version,name FROM ecommerce_poster_drafts
                WHERE team_id=:team AND user_id=:owner ORDER BY updated_at DESC,draft_id DESC
                """).bind("team", teamId).bind("owner", userId)
                .map((row, metadata) -> new PosterSummary(row.get("draft_id", UUID.class),
                        row.get("version", Long.class), row.get("name", String.class))).all();
    }

    /**
     * 读取当前空间的个人草稿。
     * @param teamId 当前团队
     * @param userId 当前用户
     * @param draftId 草稿标识
     * @return 草稿正文与当前版本
     */
    public Mono<PosterDraft> posterDraft(long teamId, long userId, UUID draftId) {
        return database.sql("""
                SELECT name,version,document::text AS document FROM ecommerce_poster_drafts
                WHERE draft_id=:id AND team_id=:team AND user_id=:owner
                """).bind("id", draftId).bind("team", teamId).bind("owner", userId)
                .map((row, metadata) -> new PosterDraft(draftId, row.get("version", Long.class),
                        row.get("name", String.class), JSON.parseObject(row.get("document", String.class), PosterDocument.class))).one();
    }

    /**
     * 新建或按归属和版本覆盖保存草稿。
     * @param teamId 当前团队
     * @param userId 当前用户
     * @param draft 已分配标识和校验过的草稿
     * @return 写入后的草稿摘要，版本冲突返回空
     */
    public Mono<PosterSummary> savePosterDraft(long teamId, long userId, PosterDraft draft) {
        var query = database.sql(draft.version() == 0 ? """
                INSERT INTO ecommerce_poster_drafts(draft_id,team_id,user_id,name,document)
                VALUES(:id,:team,:owner,:name,CAST(:document AS jsonb)) RETURNING version
                """ : """
                UPDATE ecommerce_poster_drafts SET name=:name,document=CAST(:document AS jsonb),updated_at=now(),version=version+1
                WHERE draft_id=:id AND team_id=:team AND user_id=:owner AND version=:version RETURNING version
                """);
        if (draft.version() > 0) query = query.bind("version", draft.version());
        return query.bind("id", draft.draftId()).bind("team", teamId).bind("owner", userId)
                .bind("name", draft.name()).bind("document", JSON.toJSONString(draft.document()))
                .map((row, metadata) -> new PosterSummary(draft.draftId(), row.get("version", Long.class), draft.name())).one();
    }

    /**
     * 删除本人指定版本的草稿，原图仍由素材库管理。
     * @param teamId 当前团队
     * @param userId 当前用户
     * @param request 目标草稿和版本
     * @return 删除行数
     */
    public Mono<Long> deletePosterDraft(long teamId, long userId, DeletePosterDraft request) {
        return database.sql("""
                DELETE FROM ecommerce_poster_drafts WHERE draft_id=:id AND team_id=:team AND user_id=:owner AND version=:version
                """).bind("id", request.draftId()).bind("team", teamId).bind("owner", userId)
                .bind("version", request.version()).fetch().rowsUpdated();
    }
}
