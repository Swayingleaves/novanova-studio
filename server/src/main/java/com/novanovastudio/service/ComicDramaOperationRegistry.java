package com.novanovastudio.service;

import com.novanovastudio.agent.AgentEventEmitter;
import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.dto.ComicDramaDtos;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;
import reactor.core.publisher.Sinks;

/**
 * 漫剧异步耗时操作（拆镜头 / 合成提示词）内存注册表。
 * <p>
 * 负责维护进行中操作的逐项状态、有界实时流缓冲与取消信号，
 * 通过统一 SSE 通道推送增量，并支持页面刷新/切回项目时还原当前活跃操作。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-29 00:32
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class ComicDramaOperationRegistry {

    /** 内存中每项保留的流式预览最大字符数，防止长时间运行内存膨胀。 */
    static final int MAX_STREAM_BUFFER_CHARS = 3000;

    /** Agent SSE 事件发射器。 */
    private final AgentEventEmitter eventEmitter;

    /** 当前活跃操作映射（key = operationId）。 */
    private final ConcurrentHashMap<String, OperationHandle> activeOperations = new ConcurrentHashMap<>();

    /**
     * 注册一个新的漫剧异步操作，并立即发射 {@code comic-drama-op-init} 事件。
     */
    public OperationHandle register(Long userId, String projectId, String sessionId, String operationId,
                                    String kind, String title, String model,
                                    List<ComicDramaDtos.OperationItemSnapshot> initialItems) {
        return register(userId, projectId, sessionId, operationId, kind, title, model, initialItems, null);
    }

    /**
     * 注册一个新的漫剧异步操作（可携带分集标识），并立即发射 {@code comic-drama-op-init} 事件。
     */
    public OperationHandle register(Long userId, String projectId, String sessionId, String operationId,
                                    String kind, String title, String model,
                                    List<ComicDramaDtos.OperationItemSnapshot> initialItems,
                                    String episodeId) {
        OperationHandle handle = new OperationHandle(
                this, userId, projectId, sessionId, operationId, kind, title, model, initialItems, episodeId);
        activeOperations.put(operationId, handle);
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("projectId", projectId);
        payload.put("operation", handle.snapshot());
        emitEvent(userId, AgentEvent.comicDramaOperation(
                "comic-drama-op-init", sessionId, operationId, payload));
        return handle;
    }

    /** 判断指定用户与项目当前是否存在指定类型的活跃异步操作，防止双击重复启动双倍扣费。 */
    public boolean hasActiveOperation(Long userId, String projectId, String kind) {
        if (userId == null || !StringUtils.hasText(projectId) || !StringUtils.hasText(kind)) {
            return false;
        }
        return activeOperations.values().stream()
                .anyMatch(handle -> Objects.equals(handle.userId, userId)
                        && projectId.equals(handle.projectId)
                        && kind.equals(handle.kind)
                        && !handle.completed.get());
    }

    /** 查询指定用户与项目当前正在运行中的异步操作快照。 */
    public List<ComicDramaDtos.ActiveOperationSnapshot> listActive(Long userId, String projectId) {
        if (userId == null || !StringUtils.hasText(projectId)) {
            return List.of();
        }
        return activeOperations.values().stream()
                .filter(handle -> Objects.equals(handle.userId, userId) && projectId.equals(handle.projectId))
                .sorted((a, b) -> Long.compare(a.startedAt, b.startedAt))
                .map(OperationHandle::snapshot)
                .toList();
    }

    /** 请求取消指定用户的异步操作（若已进入不可逆落库阶段或已终结则返回 false）。 */
    public boolean cancel(Long userId, String projectId, String operationId) {
        if (userId == null || !StringUtils.hasText(projectId) || !StringUtils.hasText(operationId)) {
            return false;
        }
        OperationHandle handle = activeOperations.get(operationId);
        if (handle == null || !Objects.equals(handle.userId, userId) || !projectId.equals(handle.projectId)) {
            return false;
        }
        return handle.requestCancel();
    }

    /** 移除已完成的操作。 */
    private void unregister(String operationId, OperationHandle handle) {
        activeOperations.remove(operationId, handle);
    }

    /** 安全发送 SSE 事件。 */
    private void emitEvent(Long userId, AgentEvent event) {
        if (eventEmitter != null && userId != null && StringUtils.hasText(event.sessionId())) {
            eventEmitter.emit(userId, event);
        }
    }

    /** 单个异步操作的可变线程安全句柄。 */
    public static final class OperationHandle {

        private final ComicDramaOperationRegistry registry;
        private final Long userId;
        private final String projectId;
        private final String sessionId;
        private final String operationId;
        private final String kind;
        private final String title;
        private final String model;
        private final String episodeId;
        private final long startedAt;
        private final Sinks.One<Void> cancelSink = Sinks.one();
        private final AtomicBoolean canceled = new AtomicBoolean(false);
        private final AtomicBoolean finalizing = new AtomicBoolean(false);
        private final AtomicBoolean completed = new AtomicBoolean(false);
        private final List<String> itemOrder = new ArrayList<>();
        private final Map<String, MutableItem> items = new LinkedHashMap<>();
        private String status = "running";
        private BigDecimal overrideTotalCredits;
        private Long overrideTotalTokens;

        private OperationHandle(ComicDramaOperationRegistry registry, Long userId, String projectId,
                                String sessionId, String operationId, String kind, String title, String model,
                                List<ComicDramaDtos.OperationItemSnapshot> initialItems, String episodeId) {
            this.registry = registry;
            this.userId = userId;
            this.projectId = projectId;
            this.sessionId = sessionId;
            this.operationId = operationId;
            this.kind = kind;
            this.title = title;
            this.model = model == null ? "" : model;
            this.episodeId = StringUtils.hasText(episodeId) ? episodeId.trim() : null;
            this.startedAt = System.currentTimeMillis();
            if (initialItems != null) {
                for (ComicDramaDtos.OperationItemSnapshot item : initialItems) {
                    itemOrder.add(item.id());
                    items.put(item.id(), MutableItem.from(item));
                }
            }
        }

        /** 返回只完成一次的中止/取消信号 Mono。 */
        public Mono<Void> cancelSignal() {
            return cancelSink.asMono();
        }

        /** 判断操作是否已被用户请求取消。 */
        public boolean isCanceled() {
            return canceled.get();
        }

        /** 原子进入不可逆落库阶段；进入后不再接受新的取消请求。 */
        public boolean tryBeginFinalize() {
            return !completed.get() && !canceled.get() && finalizing.compareAndSet(false, true);
        }

        /** 幂等触发用户取消信号；若已终结或正在不可逆落库则返回 false。 */
        public boolean requestCancel() {
            if (completed.get() || finalizing.get()) {
                return false;
            }
            if (canceled.compareAndSet(false, true)) {
                cancelSink.tryEmitEmpty();
            }
            return true;
        }

        /** 内部异常/余额不足时触发中止信号（不置用户 canceled 标志）。 */
        public void requestAbortSignal() {
            cancelSink.tryEmitEmpty();
        }

        /** 标记子项进入执行态。 */
        public void markItemRunning(String itemId, String statusText) {
            if (completed.get()) {
                return;
            }
            ComicDramaDtos.OperationItemSnapshot updated;
            ComicDramaDtos.ActiveOperationSnapshot op;
            synchronized (this) {
                if (completed.get()) {
                    return;
                }
                MutableItem item = items.get(itemId);
                if (item == null || "done".equals(item.status) || "failed".equals(item.status)) {
                    return;
                }
                item.status = "running";
                item.statusText = StringUtils.hasText(statusText) ? statusText : "执行中";
                updated = item.toSnapshot();
                op = buildSnapshotLocked();
            }
            emitItem(updated, op, false);
        }

        /** 标记子项正在重试，并清空上一轮残缺流式缓冲避免拼接乱码。 */
        public void markItemRetry(String itemId, int retryCount, String reason) {
            if (completed.get()) {
                return;
            }
            ComicDramaDtos.OperationItemSnapshot updated;
            ComicDramaDtos.ActiveOperationSnapshot op;
            synchronized (this) {
                if (completed.get()) {
                    return;
                }
                MutableItem item = items.get(itemId);
                if (item == null || "done".equals(item.status) || "failed".equals(item.status)) {
                    return;
                }
                item.status = "warning";
                item.statusText = "第 " + retryCount + " 次重试";
                item.detailText = truncateDetail(reason);
                item.streamThinking = "";
                item.streamOutput = "";
                updated = item.toSnapshot();
                op = buildSnapshotLocked();
            }
            emitItem(updated, op, true);
        }

        /** 追加子项实时流增量（thinking / text / status），仅在内存中保留有界尾巴。 */
        public void appendStream(String itemId, String streamKind, String delta) {
            if (!StringUtils.hasText(itemId) || !StringUtils.hasText(delta) || completed.get()) {
                return;
            }
            String effectiveKind = StringUtils.hasText(streamKind) ? streamKind : "text";
            synchronized (this) {
                if (completed.get()) {
                    return;
                }
                MutableItem item = items.get(itemId);
                if (item == null) {
                    return;
                }
                if ("thinking".equals(effectiveKind)) {
                    item.streamThinking = appendBounded(item.streamThinking, delta);
                } else if ("status".equals(effectiveKind)) {
                    item.statusText = delta;
                } else {
                    item.streamOutput = appendBounded(item.streamOutput, delta);
                }
            }
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("projectId", projectId);
            payload.put("operationId", operationId);
            payload.put("itemId", itemId);
            payload.put("streamKind", effectiveKind);
            payload.put("delta", delta);
            registry.emitEvent(userId, AgentEvent.comicDramaOperation(
                    "comic-drama-op-stream", sessionId, operationId, payload));
        }

        /** 标记子项执行成功并更新费用/Token/耗时。 */
        public void markItemDone(String itemId, String meta, String statusText,
                                 BigDecimal credits, long totalTokens, long durationMs) {
            if (completed.get()) {
                return;
            }
            ComicDramaDtos.OperationItemSnapshot updated;
            ComicDramaDtos.ActiveOperationSnapshot op;
            synchronized (this) {
                if (completed.get()) {
                    return;
                }
                MutableItem item = items.get(itemId);
                if (item == null) {
                    return;
                }
                item.status = "done";
                if (StringUtils.hasText(meta)) {
                    item.meta = meta;
                }
                item.statusText = StringUtils.hasText(statusText) ? statusText : "已完成";
                item.detailText = "";
                item.durationMs = Math.max(0L, durationMs);
                item.chargedCredits = credits == null ? BigDecimal.ZERO : credits;
                item.totalTokens = Math.max(0L, totalTokens);
                updated = item.toSnapshot();
                op = buildSnapshotLocked();
            }
            emitItem(updated, op, false);
        }

        /** 标记子项执行失败并记录失败原因（不含已发生扣费）。 */
        public void markItemFailed(String itemId, String errorMessage, long durationMs) {
            markItemFailed(itemId, errorMessage, BigDecimal.ZERO, 0L, durationMs);
        }

        /** 标记子项执行失败并记录失败原因及失败/重试前已发生的真实积分与 Token。 */
        public void markItemFailed(String itemId, String errorMessage,
                                   BigDecimal credits, long totalTokens, long durationMs) {
            if (completed.get()) {
                return;
            }
            ComicDramaDtos.OperationItemSnapshot updated;
            ComicDramaDtos.ActiveOperationSnapshot op;
            synchronized (this) {
                if (completed.get()) {
                    return;
                }
                MutableItem item = items.get(itemId);
                if (item == null) {
                    return;
                }
                item.status = "failed";
                item.statusText = "失败";
                item.detailText = truncateDetail(errorMessage);
                item.durationMs = Math.max(0L, durationMs);
                if (credits != null && credits.compareTo(BigDecimal.ZERO) > 0) {
                    item.chargedCredits = credits;
                }
                if (totalTokens > 0L) {
                    item.totalTokens = totalTokens;
                }
                updated = item.toSnapshot();
                op = buildSnapshotLocked();
            }
            emitItem(updated, op, false);
        }

        /** 取消时把尚未进入终态的子项统一标记为已取消。 */
        public void markRemainingCanceled() {
            markRemainingAborted("已取消", "已中止未完成步骤");
        }

        /** 异常、余额不足或取消中止时，统一收敛剩余未完成子项，防止永久停留转圈态。 */
        public void markRemainingAborted(String statusText, String detailText) {
            if (completed.get()) {
                return;
            }
            List<Map.Entry<ComicDramaDtos.OperationItemSnapshot, ComicDramaDtos.ActiveOperationSnapshot>> events = new ArrayList<>();
            synchronized (this) {
                if (completed.get()) {
                    return;
                }
                for (String id : itemOrder) {
                    MutableItem item = items.get(id);
                    if (item != null && !"done".equals(item.status) && !"failed".equals(item.status)) {
                        item.status = "warning";
                        item.statusText = StringUtils.hasText(statusText) ? statusText : "已中止";
                        item.detailText = truncateDetail(detailText);
                        events.add(Map.entry(item.toSnapshot(), buildSnapshotLocked()));
                    }
                }
            }
            for (var entry : events) {
                emitItem(entry.getKey(), entry.getValue(), false);
            }
        }

        /** 终结前用全局 TokenUsageAccumulator 同步真实总消耗，覆盖仅按已完成子项累加的遗漏。 */
        public synchronized void syncTotalUsage(BigDecimal totalCredits, long totalTokens) {
            if (totalCredits != null) {
                this.overrideTotalCredits = totalCredits;
            }
            if (totalTokens >= 0L) {
                this.overrideTotalTokens = totalTokens;
            }
        }

        /** 后台流异常退出或被意外中断时的终结兜底，防止内存泄漏与僵尸运行态。 */
        public void ensureFinalizedOnAbort(String fallbackReason) {
            if (completed.get()) {
                return;
            }
            markRemainingAborted("已中断", fallbackReason);
            complete("failed", Map.of(
                    "errorMessage", StringUtils.hasText(fallbackReason) ? fallbackReason : "后台任务异常中断",
                    "workspaceChanged", false));
        }

        /** 构建当前操作完整快照（包含内存中的流式预览，供刷新续接）。 */
        public synchronized ComicDramaDtos.ActiveOperationSnapshot snapshot() {
            return buildSnapshotLocked();
        }

        /** 构建写入历史卡片的精简时间线明细（剔除原始思考与输出流文本）。 */
        public synchronized List<Map<String, Object>> toCompactHistoryItems() {
            List<Map<String, Object>> compact = new ArrayList<>(itemOrder.size());
            for (String id : itemOrder) {
                MutableItem item = items.get(id);
                if (item == null) {
                    continue;
                }
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("id", item.id);
                row.put("name", item.name);
                if (StringUtils.hasText(item.meta)) {
                    row.put("meta", item.meta);
                }
                row.put("status", item.status);
                if (StringUtils.hasText(item.statusText)) {
                    row.put("statusText", item.statusText);
                }
                if (StringUtils.hasText(item.detailText)) {
                    row.put("detailText", item.detailText);
                }
                row.put("durationMs", item.durationMs);
                row.put("chargedCredits", CreditAmounts.of(item.chargedCredits).stripTrailingZeros().toPlainString());
                row.put("totalTokens", item.totalTokens);
                compact.add(row);
            }
            return compact;
        }

        /** 终结操作、从注册表移除并发射 {@code comic-drama-op-complete} 事件。 */
        public void complete(String finalStatus, Map<String, Object> extraPayload) {
            if (!completed.compareAndSet(false, true)) {
                return;
            }
            ComicDramaDtos.ActiveOperationSnapshot finalSnapshot;
            synchronized (this) {
                this.status = StringUtils.hasText(finalStatus) ? finalStatus : "done";
                finalSnapshot = buildSnapshotLocked();
            }
            registry.unregister(operationId, this);
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("projectId", projectId);
            payload.put("operationId", operationId);
            payload.put("kind", kind);
            payload.put("status", this.status);
            payload.put("operation", finalSnapshot);
            if (extraPayload != null && !extraPayload.isEmpty()) {
                payload.putAll(extraPayload);
            }
            registry.emitEvent(userId, AgentEvent.comicDramaOperation(
                    "comic-drama-op-complete", sessionId, operationId, payload));
        }

        private void emitItem(ComicDramaDtos.OperationItemSnapshot item,
                              ComicDramaDtos.ActiveOperationSnapshot op,
                              boolean resetStream) {
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("projectId", projectId);
            payload.put("operationId", operationId);
            payload.put("item", item);
            payload.put("summary", op.summary());
            payload.put("completedCount", op.completedCount());
            payload.put("failedCount", op.failedCount());
            payload.put("chargedCredits", CreditAmounts.of(op.chargedCredits()).stripTrailingZeros().toPlainString());
            payload.put("totalTokens", op.totalTokens());
            if (resetStream) {
                payload.put("resetStream", true);
            }
            registry.emitEvent(userId, AgentEvent.comicDramaOperation(
                    "comic-drama-op-item", sessionId, operationId, payload));
        }

        private ComicDramaDtos.ActiveOperationSnapshot buildSnapshotLocked() {
            int total = itemOrder.size();
            int doneCount = 0;
            int failCount = 0;
            BigDecimal credits = BigDecimal.ZERO;
            long tokens = 0L;
            List<ComicDramaDtos.OperationItemSnapshot> snapshots = new ArrayList<>(total);
            for (String id : itemOrder) {
                MutableItem item = items.get(id);
                if (item == null) {
                    continue;
                }
                if ("done".equals(item.status)) {
                    doneCount++;
                } else if ("failed".equals(item.status)) {
                    failCount++;
                }
                if (item.chargedCredits != null) {
                    credits = credits.add(item.chargedCredits);
                }
                tokens += item.totalTokens;
                snapshots.add(item.toSnapshot());
            }
            if (overrideTotalCredits != null && overrideTotalCredits.compareTo(credits) > 0) {
                credits = overrideTotalCredits;
            }
            if (overrideTotalTokens != null && overrideTotalTokens > tokens) {
                tokens = overrideTotalTokens;
            }
            BigDecimal roundedCredits = CreditAmounts.of(credits);
            boolean singleSegmentSplit = "splitShots".equals(kind) && total == 1
                    && !itemOrder.isEmpty()
                    && items.get(itemOrder.getFirst()) != null
                    && !items.get(itemOrder.getFirst()).name.startsWith("第");
            String unit = "splitShots".equals(kind) ? (singleSegmentSplit ? "段" : "场") : "镜";
            StringBuilder summary = new StringBuilder();
            summary.append(doneCount).append("/").append(total).append(" ").append(unit);
            if (failCount > 0) {
                summary.append(" · ").append(failCount).append(" 失败");
            }
            if (roundedCredits.compareTo(BigDecimal.ZERO) > 0) {
                summary.append(" · ").append(roundedCredits.stripTrailingZeros().toPlainString()).append(" 积分");
            }
            if (tokens > 0) {
                summary.append(" · ").append(formatCompactTokens(tokens)).append(" tokens");
            }
            return new ComicDramaDtos.ActiveOperationSnapshot(
                    operationId, projectId, kind, title, model, status, summary.toString(),
                    total, doneCount, failCount, roundedCredits, tokens, startedAt, List.copyOf(snapshots), episodeId);
        }

        private static String appendBounded(String existing, String delta) {
            String combined = (existing == null ? "" : existing) + delta;
            if (combined.length() <= MAX_STREAM_BUFFER_CHARS) {
                return combined;
            }
            return combined.substring(combined.length() - MAX_STREAM_BUFFER_CHARS);
        }

        private static String truncateDetail(String text) {
            if (!StringUtils.hasText(text)) {
                return "";
            }
            String trimmed = text.trim();
            return trimmed.length() <= 240 ? trimmed : trimmed.substring(0, 240) + "…";
        }

        private static String formatCompactTokens(long tokens) {
            if (tokens >= 1000) {
                return String.format(Locale.ROOT, "%.1fk", tokens / 1000.0);
            }
            return String.valueOf(tokens);
        }
    }

    /** 单个子项的可变内部状态。 */
    private static final class MutableItem {
        private final String id;
        private final String name;
        private String meta;
        private String status;
        private String statusText;
        private String detailText;
        private String streamThinking;
        private String streamOutput;
        private long durationMs;
        private BigDecimal chargedCredits;
        private long totalTokens;

        private MutableItem(String id, String name, String meta, String status, String statusText,
                            String detailText, String streamThinking, String streamOutput,
                            long durationMs, BigDecimal chargedCredits, long totalTokens) {
            this.id = id;
            this.name = name;
            this.meta = meta == null ? "" : meta;
            this.status = status == null ? "pending" : status;
            this.statusText = statusText == null ? "排队中" : statusText;
            this.detailText = detailText == null ? "" : detailText;
            this.streamThinking = streamThinking == null ? "" : streamThinking;
            this.streamOutput = streamOutput == null ? "" : streamOutput;
            this.durationMs = durationMs;
            this.chargedCredits = chargedCredits == null ? BigDecimal.ZERO : chargedCredits;
            this.totalTokens = totalTokens;
        }

        private static MutableItem from(ComicDramaDtos.OperationItemSnapshot snapshot) {
            return new MutableItem(
                    snapshot.id(), snapshot.name(), snapshot.meta(), snapshot.status(), snapshot.statusText(),
                    snapshot.detailText(), snapshot.streamThinking(), snapshot.streamOutput(),
                    snapshot.durationMs(), snapshot.chargedCredits(), snapshot.totalTokens());
        }

        private ComicDramaDtos.OperationItemSnapshot toSnapshot() {
            return new ComicDramaDtos.OperationItemSnapshot(
                    id, name, meta, status, statusText, detailText, streamThinking, streamOutput,
                    durationMs, CreditAmounts.of(chargedCredits), totalTokens);
        }
    }
}
