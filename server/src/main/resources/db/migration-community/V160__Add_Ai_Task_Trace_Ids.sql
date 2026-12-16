ALTER TABLE ai_generation_tasks
    ADD COLUMN trace_id VARCHAR(32),
    ADD COLUMN origin_request_id VARCHAR(128);

COMMENT ON COLUMN ai_generation_tasks.trace_id IS '贯穿请求与异步任务执行的链路标识';
COMMENT ON COLUMN ai_generation_tasks.origin_request_id IS '发起任务的原始请求标识，后台独立发起时为空';
