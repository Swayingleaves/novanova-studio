package com.novanovastudio.logging;

import io.micrometer.context.ContextRegistry;
import io.micrometer.context.integration.Slf4jThreadLocalAccessor;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.springframework.context.annotation.Configuration;
import reactor.core.publisher.Hooks;

/**
 * WebFlux MDC（映射诊断上下文）传播配置。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-08-01 00:00
 */
@Configuration
public class MappedDiagnosticContextConfiguration {

    /**
     * 仅传播项目管理的日志字段，覆盖调度器切换和阻塞调用的执行阶段。
     */
    @PostConstruct
    public void registerReactorHook() {
        ContextRegistry.getInstance().registerThreadLocalAccessor(
                new Slf4jThreadLocalAccessor(MappedDiagnosticContext.MANAGED_KEYS.toArray(String[]::new)));
        Hooks.enableAutomaticContextPropagation();
    }

    /**
     * 应用关闭时移除自动传播钩子及日志字段访问器。
     */
    @PreDestroy
    public void removeReactorHook() {
        Hooks.disableAutomaticContextPropagation();
        ContextRegistry.getInstance().removeThreadLocalAccessor(Slf4jThreadLocalAccessor.KEY);
    }
}
