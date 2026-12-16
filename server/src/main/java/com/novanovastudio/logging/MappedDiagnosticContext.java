package com.novanovastudio.logging;

import io.micrometer.context.integration.Slf4jThreadLocalAccessor;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.MDC;
import reactor.util.context.Context;
import reactor.util.context.ContextView;

/**
 * MDC（Mapped Diagnostic Context，映射诊断上下文）管理工具。
 * <p>
 * 业务标识先写入 Reactor Context，再由 Micrometer 在切换执行上下文时同步到线程 MDC，
 * 避免 WebFlux 切换线程后日志上下文丢失或线程复用导致上下文串联。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-08-01 00:00
 */
public final class MappedDiagnosticContext {

    /** 从请求发起到异步任务结束的链路标识 */
    public static final String TRACE_ID = "traceId";

    /** 发起异步任务的原始请求标识 */
    public static final String ORIGIN_REQUEST_ID = "originRequestId";

    /** HTTP请求标识 */
    public static final String REQUEST_ID = "requestId";

    /** 用户标识 */
    public static final String USER_ID = "userId";

    /** AI任务标识 */
    public static final String TASK_ID = "taskId";

    /** Agent会话标识 */
    public static final String SESSION_ID = "sessionId";

    /** Agent计划标识 */
    public static final String PLAN_ID = "planId";

    /** Agent计划子任务标识 */
    public static final String PLAN_TASK_ID = "planTaskId";

    /** Reactor Context中的MDC数据键 */
    private static final String REACTOR_CONTEXT_KEY = Slf4jThreadLocalAccessor.KEY;

    /** 本组件负责维护的MDC字段 */
    static final Set<String> MANAGED_KEYS = Set.of(
            TRACE_ID, ORIGIN_REQUEST_ID, REQUEST_ID, USER_ID, TASK_ID, SESSION_ID, PLAN_ID, PLAN_TASK_ID);

    /**
     * 工具类禁止实例化。
     */
    private MappedDiagnosticContext() {
    }

    /**
     * 创建不含分隔符的链路标识。
     *
     * @return 32 位十六进制链路标识
     */
    public static String newTraceId() {
        return UUID.randomUUID().toString().replace("-", "");
    }

    /**
     * 向Reactor上下文写入一个MDC字段。
     *
     * @param context Context Reactor上下文
     * @param key String MDC字段名称
     * @param value Object MDC字段值
     * @return Context 写入后的Reactor上下文
     */
    public static Context put(Context context, String key, Object value) {
        if (value == null || value.toString().isBlank()) {
            return context;
        }
        return putAll(context, Map.of(key, value.toString()));
    }

    /**
     * 向Reactor上下文批量写入MDC字段。
     *
     * @param context Context Reactor上下文
     * @param additions Map<String, String> 待写入的MDC字段
     * @return Context 写入后的Reactor上下文
     */
    public static Context putAll(Context context, Map<String, String> additions) {
        // Micrometer 在阻塞订阅时可能为缺失字段捕获空值。
        Map<String, String> values = new LinkedHashMap<>(values(context));
        additions.forEach((key, value) -> {
            if (value != null && !value.isBlank()) {
                values.put(key, value);
            }
        });
        values.values().removeIf(java.util.Objects::isNull);
        return withValues(context, values);
    }

    /**
     * 独立消费任务时隔离调度方的日志字段，保留团队、事务等其他上下文。
     *
     * @param context 订阅上下文
     * @param values 本次任务的日志字段
     * @return 仅替换日志字段的订阅上下文
     */
    public static Context withValues(Context context, Map<String, String> values) {
        return context.put(REACTOR_CONTEXT_KEY, Map.copyOf(values));
    }

    /**
     * 读取Reactor上下文中的MDC字段。
     *
     * @param contextView ContextView Reactor只读上下文
     * @return Map<String, String> MDC字段只读副本
     */
    public static Map<String, String> values(ContextView contextView) {
        if (!contextView.hasKey(REACTOR_CONTEXT_KEY)) {
            return Map.of();
        }
        return contextView.get(REACTOR_CONTEXT_KEY);
    }

    /**
     * 读取当前线程中的MDC字段，用于将请求上下文传入独立订阅流程。
     *
     * @return Map<String, String> 当前线程MDC字段副本
     */
    public static Map<String, String> currentValues() {
        Map<String, String> current = MDC.getCopyOfContextMap();
        return current == null ? Map.of() : Map.copyOf(current);
    }

    /**
     * 在当前线程临时启用指定MDC字段，作用域结束后恢复原上下文。
     *
     * @param values Map<String, String> 本次作用域使用的MDC字段
     * @return Scope 可自动关闭的MDC作用域
     */
    public static Scope open(Map<String, String> values) {
        Map<String, String> previous = MDC.getCopyOfContextMap();
        Map<String, String> active = previous == null ? new LinkedHashMap<>() : new LinkedHashMap<>(previous);
        MANAGED_KEYS.forEach(active::remove);
        active.putAll(values);
        replace(active);
        return () -> replace(previous);
    }

    /**
     * 替换当前线程MDC，并正确处理空上下文。
     *
     * @param values Map<String, String> 新的MDC字段，可为空
     */
    private static void replace(Map<String, String> values) {
        if (values == null || values.isEmpty()) {
            MDC.clear();
            return;
        }
        MDC.setContextMap(values);
    }

    /**
     * MDC作用域，关闭时恢复进入作用域前的线程上下文。
     */
    @FunctionalInterface
    public interface Scope extends AutoCloseable {

        /**
         * 关闭当前MDC作用域。
         */
        @Override
        void close();
    }
}
