package com.novanovastudio.controller;

import com.novanovastudio.logging.HeaderLogSanitizer;
import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.dto.CanvasScriptDtos;
import com.novanovastudio.service.CanvasScriptParserService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.codec.multipart.FilePart;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

/**
 * 画布剧本文件上传解析接口。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-23 12:20
 */
@Slf4j
@RestController
@RequestMapping("/api/v1/canvas/script")
@RequiredArgsConstructor
public class CanvasScriptController {

    /** 画布剧本解析服务。 */
    private final CanvasScriptParserService scriptParserService;

    /**
     * 上传 doc/docx/txt/md 剧本文件并解析为画布剧本节点数据。
     *
     * @param file 上传的剧本文件
     * @param httpRequest 当前 HTTP 请求
     * @return 解析完成的剧本结构
     */
    @PostMapping("/parseFile")
    public Mono<ApiResponse<CanvasScriptDtos.ParsedCanvasScript>> parseFile(
            @RequestPart("file") Mono<FilePart> file,
            ServerHttpRequest httpRequest) {
        log.info("画布上传剧本解析请求: url={}, headers={}", httpRequest.getURI(), HeaderLogSanitizer.sanitize(httpRequest));
        return file.flatMap(scriptParserService::parseUploadedFile)
                .map(ApiResponse::ok)
                .doOnNext(response -> log.info("画布上传剧本解析响应: code={}, title={}, sections={}",
                        response.code(),
                        response.data() == null ? "" : response.data().title(),
                        response.data() == null ? 0 : response.data().sections().size()));
    }

}
