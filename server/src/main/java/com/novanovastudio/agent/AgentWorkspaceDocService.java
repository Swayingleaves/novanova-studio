package com.novanovastudio.agent;

import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.agent.dto.AgentToolResult.ToolResult;
import com.novanovastudio.agent.dto.AgentWorkspaceDoc;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

/**
 * Agent 会话创作工作区文档服务。
 * <p>
 * 负责维护长程创作过程中产出的需求、检查表、分镜表与核对文档，
 * 并在写入或修改后直接同步到画布文本节点，实现所见即所得的画布同步。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-05 22:55
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class AgentWorkspaceDocService {

    private static final Set<String> VALID_DOC_TYPES = Set.of("spec", "checklist", "storyboard", "verification", "note");

    private final AgentWorkspaceDocRepository repository;
    private final AgentEventEmitter eventEmitter;
    private final ObjectProvider<AgentTaskOrchestrator> frontendToolExecutorProvider;

    /** 同会话同文档键串行化链，避免同轮并发 append 发生丢失覆盖 */
    private final ConcurrentHashMap<String, AtomicReference<Mono<Void>>> docWriteChains = new ConcurrentHashMap<>();

    /**
     * 列出当前会话的全部工作区文档元信息与内容长度。
     *
     * @param userId    Long 用户 ID
     * @param sessionId String 会话 ID
     * @return Mono<List<AgentWorkspaceDoc>> 文档列表
     */
    public Mono<List<AgentWorkspaceDoc>> listDocs(Long userId, String sessionId) {
        if (!StringUtils.hasText(sessionId)) {
            return Mono.just(List.of());
        }
        return repository.findBySessionId(userId, sessionId).collectList();
    }

    /**
     * 读取指定工作区文档的完整正文，并可选发出 doc-artifact(read) 时间线事件。
     *
     * @param userId    Long 用户 ID
     * @param sessionId String 会话 ID
     * @param rawDocKey String 文档键
     * @param emitEvent boolean 是否推送读文档卡片事件
     * @param callId    String 工具调用 ID
     * @return Mono<AgentWorkspaceDoc> 文档记录（不存在时返回 empty）
     */
    public Mono<AgentWorkspaceDoc> readDoc(Long userId, String sessionId, String rawDocKey, boolean emitEvent, String callId) {
        String docKey = normalizeDocKey(rawDocKey);
        if (!StringUtils.hasText(docKey)) {
            return Mono.empty();
        }
        return repository.findBySessionAndKey(userId, sessionId, docKey)
                .doOnNext(doc -> {
                    if (emitEvent && eventEmitter != null) {
                        eventEmitter.emit(userId, AgentEvent.docArtifact(
                                sessionId, callId, "read", doc.docKey(),
                                displayTitle(doc), doc.docType(), doc.canvasNodeId(),
                                doc.byteSize(), doc.lineCount(), doc.version()));
                    }
                });
    }

    /**
     * 写入或追加工作区文档，直接同步到画布文本节点并推送 doc-artifact 事件。
     *
     * @param userId       Long 用户 ID
     * @param sessionId    String 会话 ID
     * @param rawDocKey    String 文档键
     * @param rawTitle     String 展示标题
     * @param rawDocType   String 文档类型
     * @param rawMode      String 写入模式：overwrite（默认）| append
     * @param content      String 写入内容
     * @param syncToCanvas boolean 是否直接同步到画布文本节点
     * @param callId       String 工具调用 ID
     * @return Mono<WriteOutcome> 写入结果与最新元数据
     */
    public Mono<WriteOutcome> writeDoc(
            Long userId,
            String sessionId,
            String rawDocKey,
            String rawTitle,
            String rawDocType,
            String rawMode,
            String content,
            boolean syncToCanvas,
            String callId) {
        String docKey = normalizeDocKey(rawDocKey);
        if (!StringUtils.hasText(docKey)) {
            return Mono.error(new IllegalArgumentException("doc_key 不能为空"));
        }
        String mode = "append".equalsIgnoreCase(rawMode == null ? "" : rawMode.trim()) ? "append" : "overwrite";
        String docType = normalizeDocType(rawDocType);
        String title = rawTitle == null ? "" : rawTitle.trim();
        String incoming = content == null ? "" : content;

        return serializeByDoc(sessionId, docKey, () -> repository.findBySessionAndKey(userId, sessionId, docKey)
                .map(java.util.Optional::of)
                .defaultIfEmpty(java.util.Optional.empty())
                .flatMap(existingOpt -> {
                    String effectiveTitle = StringUtils.hasText(title)
                            ? title
                            : existingOpt.map(AgentWorkspaceDoc::title).filter(StringUtils::hasText).orElse(docKey);
                    String effectiveDocType = existingOpt.isPresent() && !StringUtils.hasText(rawDocType)
                            ? existingOpt.get().docType() : docType;
                    String finalContent = computeContentForMode(existingOpt.map(AgentWorkspaceDoc::content).orElse(""), incoming, mode);
                    int byteSize = utf8ByteSize(finalContent);
                    int lineCount = countLines(finalContent);
                    return repository.upsertDoc(userId, sessionId, docKey, effectiveTitle, effectiveDocType, finalContent, byteSize, lineCount)
                            .flatMap(saved -> syncToCanvas
                                    ? syncDocToCanvasNode(userId, sessionId, saved)
                                    : Mono.just(new SyncOutcome(saved, null)))
                            .map(synced -> {
                                AgentWorkspaceDoc finalDoc = synced.doc();
                                String action = finalDoc.version() <= 1 && existingOpt.isEmpty() ? "saved" : "updated";
                                emitDocEvent(userId, sessionId, callId, action, finalDoc);
                                return new WriteOutcome(finalDoc, mode, action, synced.snapshot());
                            });
                }));
    }

    /**
     * 对工作区文档执行局部精确替换，并同步到画布文本节点。
     *
     * @param userId       Long 用户 ID
     * @param sessionId    String 会话 ID
     * @param rawDocKey    String 文档键
     * @param oldText      String 待替换原文本
     * @param newText      String 替换后新文本
     * @param syncToCanvas boolean 是否直接同步到画布文本节点
     * @param callId       String 工具调用 ID
     * @return Mono<WriteOutcome> 编辑结果
     */
    public Mono<WriteOutcome> editDoc(
            Long userId,
            String sessionId,
            String rawDocKey,
            String oldText,
            String newText,
            boolean syncToCanvas,
            String callId) {
        String docKey = normalizeDocKey(rawDocKey);
        if (!StringUtils.hasText(docKey)) {
            return Mono.error(new IllegalArgumentException("doc_key 不能为空"));
        }
        if (oldText == null || oldText.isEmpty()) {
            return Mono.error(new IllegalArgumentException("old_text 不能为空"));
        }
        String replacement = newText == null ? "" : newText;
        return serializeByDoc(sessionId, docKey, () -> repository.findBySessionAndKey(userId, sessionId, docKey)
                .switchIfEmpty(Mono.error(new IllegalStateException("文档不存在，请先使用 doc_write 创建: " + docKey)))
                .flatMap(existing -> {
                    String current = existing.content() == null ? "" : existing.content();
                    int matchIndex = current.indexOf(oldText);
                    if (matchIndex < 0) {
                        return Mono.error(new IllegalStateException("未在文档 " + docKey + " 中找到匹配的原文本，请先 doc_read 核对正文。"));
                    }
                    String updated = current.substring(0, matchIndex) + replacement + current.substring(matchIndex + oldText.length());
                    int byteSize = utf8ByteSize(updated);
                    int lineCount = countLines(updated);
                    return repository.upsertDoc(userId, sessionId, docKey, existing.title(), existing.docType(), updated, byteSize, lineCount)
                            .flatMap(saved -> syncToCanvas
                                    ? syncDocToCanvasNode(userId, sessionId, saved)
                                    : Mono.just(new SyncOutcome(saved, null)))
                            .map(synced -> {
                                emitDocEvent(userId, sessionId, callId, "updated", synced.doc());
                                return new WriteOutcome(synced.doc(), "edit", "updated", synced.snapshot());
                            });
                }));
    }

    /**
     * 将工作区文档直接同步为画布文本节点（首次创建节点并记录节点ID，后续修改同节点正文）。
     *
     * @param userId    Long 用户 ID
     * @param sessionId String 会话 ID
     * @param doc       AgentWorkspaceDoc 已落库文档
     * @return Mono<AgentWorkspaceDoc> 携带最新 canvasNodeId 的文档
     */
    private Mono<SyncOutcome> syncDocToCanvasNode(Long userId, String sessionId, AgentWorkspaceDoc doc) {
        AgentTaskOrchestrator executor = frontendToolExecutorProvider == null ? null : frontendToolExecutorProvider.getIfAvailable();
        if (executor == null) {
            return Mono.just(new SyncOutcome(doc, null));
        }
        boolean creating = !StringUtils.hasText(doc.canvasNodeId());
        String targetNodeId = creating
                ? "doc-" + UUID.randomUUID().toString().replace("-", "").substring(0, 12)
                : doc.canvasNodeId();
        String toolName = creating ? "canvas_create_text_node" : "canvas_update_node_text";
        Map<String, Object> args = new LinkedHashMap<>();
        args.put("id", targetNodeId);
        args.put("title", displayTitle(doc));
        args.put("text", doc.content());
        args.put("internalSync", true);
        if (!creating) {
            args.put("createIfMissing", true);
        }
        String syncCallId = "doc-sync-" + UUID.randomUUID();
        return executor.executeFrontendTool(userId, sessionId, syncCallId, toolName, args)
                .timeout(Duration.ofSeconds(12))
                .flatMap(result -> persistSyncedNodeId(userId, sessionId, doc, targetNodeId, result)
                        .map(updatedDoc -> new SyncOutcome(updatedDoc, extractCanvasSnapshot(result))))
                .onErrorResume(error -> {
                    log.warn("工作区文档同步画布节点失败，已保留数据库文档: sessionId={}, docKey={}, reason={}",
                            sessionId, doc.docKey(), error.getMessage());
                    return Mono.just(new SyncOutcome(doc, null));
                });
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> extractCanvasSnapshot(ToolResult result) {
        if (result == null || !result.ok() || result.data() == null) {
            return null;
        }
        Object raw = result.data().get("canvasSnapshot");
        return raw instanceof Map<?, ?> map ? (Map<String, Object>) map : null;
    }

    private Mono<AgentWorkspaceDoc> persistSyncedNodeId(
            Long userId,
            String sessionId,
            AgentWorkspaceDoc doc,
            String fallbackNodeId,
            ToolResult result) {
        if (result == null || !result.ok()) {
            return Mono.just(doc);
        }
        Object returnedId = result.data() == null ? null : result.data().get("nodeId");
        String resolvedId = returnedId instanceof String s && StringUtils.hasText(s) ? s.trim() : fallbackNodeId;
        if (resolvedId.equals(doc.canvasNodeId())) {
            return Mono.just(doc);
        }
        return repository.updateCanvasNodeId(userId, sessionId, doc.docKey(), resolvedId)
                .thenReturn(new AgentWorkspaceDoc(
                        doc.id(), doc.sessionId(), doc.userId(), doc.docKey(), doc.title(), doc.docType(),
                        doc.content(), resolvedId, doc.byteSize(), doc.lineCount(), doc.version(),
                        doc.createdAt(), doc.updatedAt()));
    }

    private void emitDocEvent(Long userId, String sessionId, String callId, String action, AgentWorkspaceDoc doc) {
        if (eventEmitter == null) {
            return;
        }
        eventEmitter.emit(userId, AgentEvent.docArtifact(
                sessionId, callId, action, doc.docKey(), displayTitle(doc), doc.docType(),
                doc.canvasNodeId(), doc.byteSize(), doc.lineCount(), doc.version()));
    }

    private <T> Mono<T> serializeByDoc(String sessionId, String docKey, Supplier<Mono<T>> taskSupplier) {
        String lockKey = sessionId + ":" + docKey;
        return Mono.deferContextual(ctx -> {
            reactor.core.publisher.Sinks.One<T> resultSink = reactor.core.publisher.Sinks.one();
            reactor.core.publisher.Sinks.Empty<Void> gate = reactor.core.publisher.Sinks.empty();
            AtomicReference<Mono<Void>> chain = docWriteChains.computeIfAbsent(lockKey, ignored -> new AtomicReference<>(Mono.empty()));
            Mono<Void> previous = chain.getAndSet(gate.asMono());
            previous.then(Mono.defer(() -> taskSupplier.get().contextWrite(ctx)))
                    .doOnSuccess(resultSink::tryEmitValue)
                    .doOnError(resultSink::tryEmitError)
                    .doFinally(ignored -> gate.tryEmitEmpty())
                    .subscribe(
                            ignored -> { },
                            error -> log.debug("工作区文档串行化队列异常: {}", error.getMessage()));
            return resultSink.asMono();
        });
    }

    private String computeContentForMode(String existingContent, String incoming, String mode) {
        if (!"append".equals(mode) || !StringUtils.hasText(existingContent)) {
            return incoming;
        }
        if (incoming.isEmpty()) {
            return existingContent;
        }
        return existingContent.endsWith("\n") ? existingContent + incoming : existingContent + "\n" + incoming;
    }

    private String normalizeDocKey(String rawDocKey) {
        if (!StringUtils.hasText(rawDocKey)) {
            return "";
        }
        String trimmed = rawDocKey.trim().replaceAll("[\\s/\\\\]+", "_");
        return trimmed.length() > 120 ? trimmed.substring(0, 120) : trimmed;
    }

    private String normalizeDocType(String rawDocType) {
        if (!StringUtils.hasText(rawDocType)) {
            return "note";
        }
        String normalized = rawDocType.trim().toLowerCase(Locale.ROOT);
        return VALID_DOC_TYPES.contains(normalized) ? normalized : "note";
    }

    private String displayTitle(AgentWorkspaceDoc doc) {
        return StringUtils.hasText(doc.title()) ? doc.title() : doc.docKey();
    }

    private int utf8ByteSize(String text) {
        return text == null ? 0 : text.getBytes(StandardCharsets.UTF_8).length;
    }

    private int countLines(String text) {
        if (text == null || text.isEmpty()) {
            return 0;
        }
        return text.split("\\R", -1).length;
    }

    private record SyncOutcome(AgentWorkspaceDoc doc, Map<String, Object> snapshot) {}

    /**
     * 工作区文档写入或局部编辑结果。
     *
     * @param doc            AgentWorkspaceDoc 最新文档记录
     * @param mode           String 操作模式（overwrite | append | edit）
     * @param action         String 事件动作（saved | updated）
     * @param syncedSnapshot Map 同步后最新的画布结构快照，可为空
     */
    public record WriteOutcome(
            AgentWorkspaceDoc doc,
            String mode,
            String action,
            Map<String, Object> syncedSnapshot
    ) {
        public WriteOutcome(AgentWorkspaceDoc doc, String mode, String action) {
            this(doc, mode, action, null);
        }
    }
}
