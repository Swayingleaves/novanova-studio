-- 文本模型按Token计费新增缓存写入Token支持

ALTER TABLE user_credit_transactions
    ADD COLUMN cache_write_tokens BIGINT;

COMMENT ON COLUMN user_credit_transactions.cache_write_tokens IS '缓存写入输入Token数';

COMMENT ON COLUMN platform_ai_model_configs.text_billing_configuration IS '文本模型按Token计费配置（输入/输出/缓存命中/缓存写入每百万Token积分单价、可选知识库切批容量及高级分时段计费）';
