package com.novanovastudio.controller;

import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.dto.ScriptDirectImportDtos;
import com.novanovastudio.service.ScriptDirectImportService;
import jakarta.validation.Valid;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

/**
 * 剧本免改编直导预览、校对、AI 行级标注、设定补全与确认入库接口。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-21 11:05
 */
@Slf4j
@RestController
@RequestMapping("/api/v1/script/directImport")
@RequiredArgsConstructor
public class ScriptDirectImportController {

    /** 日志中必须脱敏的请求头。 */
    private static final Set<String> SENSITIVE_HEADERS = Set.of(
            "authorization", "proxy-authorization", "cookie", "set-cookie",
            "x-api-key", "api-key", "x-auth-token", "x-access-token", "x-refresh-token");

    /** 直导业务服务。 */
    private final ScriptDirectImportService service;

    /**
     * 读取或即时生成直导预览。
     *
     * @param request ProjectRequest 项目请求
     * @param httpRequest ServerHttpRequest HTTP 请求
     * @return 直导预览对象
     */
    @PostMapping("/getPreview")
    public Mono<ApiResponse<ScriptDirectImportDtos.Preview>> getPreview(
            @Valid @RequestBody ScriptDirectImportDtos.ProjectRequest request, ServerHttpRequest httpRequest) {
        return execute("读取剧本直导预览", httpRequest, request, service.getPreview(request.projectId()));
    }

    /**
     * 使用免费规则引擎重新解析原文并刷新预览。
     *
     * @param request ReparseRequest 重解析请求
     * @param httpRequest ServerHttpRequest HTTP 请求
     * @return 新预览对象
     */
    @PostMapping("/reparse")
    public Mono<ApiResponse<ScriptDirectImportDtos.Preview>> reparse(
            @Valid @RequestBody ScriptDirectImportDtos.ReparseRequest request, ServerHttpRequest httpRequest) {
        return execute("重新规则解析剧本", httpRequest, request, service.reparse(request));
    }

    /**
     * 保存人工校对后的预览草稿。
     *
     * @param request SavePreviewRequest 保存请求
     * @param httpRequest ServerHttpRequest HTTP 请求
     * @return 保存后的预览对象
     */
    @PostMapping("/savePreview")
    public Mono<ApiResponse<ScriptDirectImportDtos.Preview>> savePreview(
            @Valid @RequestBody ScriptDirectImportDtos.SavePreviewRequest request, ServerHttpRequest httpRequest) {
        return execute("保存剧本直导校对", httpRequest, request, service.savePreview(request));
    }

    /**
     * 免费估算选定分集 AI 行级结构标注消耗积分。
     *
     * @param request AiRecognizeRequest 报价请求
     * @param httpRequest ServerHttpRequest HTTP 请求
     * @return 报价结果
     */
    @PostMapping("/quoteAiRecognize")
    public Mono<ApiResponse<ScriptDirectImportDtos.AiRecognizeQuote>> quoteAiRecognize(
            @Valid @RequestBody ScriptDirectImportDtos.AiRecognizeRequest request, ServerHttpRequest httpRequest) {
        return execute("剧本直导AI识别报价", httpRequest, request, service.quoteAiRecognize(request));
    }

    /**
     * 执行选定分集 AI 行级结构标注（仅返回行号标签，逐字回填原文）。
     *
     * @param request AiRecognizeRequest 执行请求
     * @param httpRequest ServerHttpRequest HTTP 请求
     * @return 更新后的预览与 Token 用量
     */
    @PostMapping("/aiRecognize")
    public Mono<ApiResponse<ScriptDirectImportDtos.AiRecognizeResponse>> aiRecognize(
            @Valid @RequestBody ScriptDirectImportDtos.AiRecognizeRequest request, ServerHttpRequest httpRequest) {
        return execute("剧本直导AI识别", httpRequest, request, service.aiRecognize(request));
    }

    /**
     * 免费估算 AI 补全设定与梗概消耗积分。
     *
     * @param request AiEnrichRequest 报价请求
     * @param httpRequest ServerHttpRequest HTTP 请求
     * @return 报价结果
     */
    @PostMapping("/quoteAiEnrich")
    public Mono<ApiResponse<ScriptDirectImportDtos.AiEnrichQuote>> quoteAiEnrich(
            @Valid @RequestBody ScriptDirectImportDtos.AiEnrichRequest request, ServerHttpRequest httpRequest) {
        return execute("剧本直导AI补全报价", httpRequest, request, service.quoteAiEnrich(request));
    }

    /**
     * 执行 AI 补全设定与梗概（不改动剧本正文）。
     *
     * @param request AiEnrichRequest 执行请求
     * @param httpRequest ServerHttpRequest HTTP 请求
     * @return 更新后的预览与 Token 用量
     */
    @PostMapping("/aiEnrich")
    public Mono<ApiResponse<ScriptDirectImportDtos.AiEnrichResponse>> aiEnrich(
            @Valid @RequestBody ScriptDirectImportDtos.AiEnrichRequest request, ServerHttpRequest httpRequest) {
        return execute("剧本直导AI补全设定", httpRequest, request, service.aiEnrich(request));
    }

    /**
     * 确认将直导预览写入正式剧本表。
     *
     * @param request ConfirmRequest 确认请求
     * @param httpRequest ServerHttpRequest HTTP 请求
     * @return 写入结果统计
     */
    @PostMapping("/confirm")
    public Mono<ApiResponse<ScriptDirectImportDtos.ConfirmResult>> confirm(
            @Valid @RequestBody ScriptDirectImportDtos.ConfirmRequest request, ServerHttpRequest httpRequest) {
        return execute("确认写入正式剧本", httpRequest, request, service.confirm(request));
    }

    private <T> Mono<ApiResponse<T>> execute(String operationName, ServerHttpRequest httpRequest,
                                             Object request, Mono<T> operation) {
        log.debug("{}请求: url={}, headers={}, request={}", operationName, httpRequest.getURI(),
                sanitizedHeaders(httpRequest), request);
        return operation.map(ApiResponse::ok)
                .doOnNext(response -> log.debug("{}响应: response={}", operationName, response));
    }

    private Map<String, List<String>> sanitizedHeaders(ServerHttpRequest httpRequest) {
        Map<String, List<String>> headers = new LinkedHashMap<>();
        httpRequest.getHeaders().forEach((name, values) -> headers.put(name,
                SENSITIVE_HEADERS.contains(name.toLowerCase(Locale.ROOT))
                        ? List.of("[已脱敏]") : List.copyOf(values)));
        return headers;
    }
}
