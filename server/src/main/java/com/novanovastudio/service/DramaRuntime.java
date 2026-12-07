package com.novanovastudio.service;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.entity.CreationAgentRequest;
import com.novanovastudio.repository.CreationAgentRequestRepository;
import com.novanovastudio.repository.DramaRepository;
import java.math.BigDecimal;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

/**
 * 短剧文本请求的实时消耗记录与活动请求释放。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-11-14 00:40
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class DramaRuntime {

    /** 积分服务。 */
    private final CreditService creditService;

    /** 短剧仓储。 */
    private final DramaRepository dramaRepository;

    /** 主Agent请求仓储。 */
    private final CreationAgentRequestRepository requestRepository;

    /**
     * 累加本次短剧文本请求实时扣除的积分到项目总额上。
     *
     * @param projectId 项目ID
     * @param delta 本次实扣积分
     * @return 完成信号
     */
    public Mono<Void> recordChargedCredits(String projectId, BigDecimal delta) {
        if (!StringUtils.hasText(projectId) || delta == null || delta.compareTo(BigDecimal.ZERO) <= 0) {
            return Mono.empty();
        }
        return dramaRepository.addCredits(projectId, delta);
    }

    /**
     * 释放短剧活动请求占用标记；按Token实时扣费后不再执行整单退款。
     *
     * @param request 主Agent请求
     * @return 完成信号
     */
    public Mono<Void> release(CreationAgentRequest request) {
        if (request == null || !DramaStageRules.ENTRY.equals(request.getEntrySource())) {
            return Mono.empty();
        }
        JSONObject payload = payload(request.getRequestData());
        String projectId = payload.getString("projectId");
        return StringUtils.hasText(projectId) ? dramaRepository.clearActive(projectId, request.getId()) : Mono.empty();
    }

    /**
     * 服务中断后清理活动请求占位，按Token实时扣费已落账的流水保持不变。
     *
     * @param request 已中断请求
     * @return 完成信号
     */
    public Mono<Void> releaseInterrupted(CreationAgentRequest request) {
        return requestRepository.findById(request.getId()).defaultIfEmpty(request).flatMap(this::release);
    }

    private JSONObject payload(String requestData) {
        JSONObject payload = StringUtils.hasText(requestData) ? JSON.parseObject(requestData) : null;
        return payload == null ? new JSONObject() : payload;
    }
}
