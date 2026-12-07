-- 文本模型按Token计费与流水明细支持

ALTER TABLE platform_ai_model_configs
    ADD COLUMN text_billing_configuration JSONB;

COMMENT ON COLUMN platform_ai_model_configs.text_billing_configuration IS '文本模型按Token计费配置（输入/输出/缓存每百万Token积分单价及可选知识库切批容量）';

ALTER TABLE platform_ai_model_configs
    DROP CONSTRAINT ck_platform_ai_model_configs_credit_unit;

ALTER TABLE platform_ai_model_configs
    ADD CONSTRAINT ck_platform_ai_model_configs_credit_unit
        CHECK (credit_unit IN ('generation', 'second', 'token'));

COMMENT ON COLUMN platform_ai_model_configs.credit_unit IS '积分计费单位：generation按次，second按视频秒数，token按百万Token';

UPDATE platform_ai_model_configs
SET credit_unit = 'token',
    credit_cost = 0,
    updated_at = CURRENT_TIMESTAMP
WHERE model_type = 'text';

ALTER TABLE user_credit_transactions
    DROP CONSTRAINT ck_user_credit_transactions_type;

ALTER TABLE user_credit_transactions
    ADD CONSTRAINT ck_user_credit_transactions_type
        CHECK (transaction_type IN (
            'initial_grant', 'task_charge', 'task_refund', 'task_requery_charge', 'token_charge',
            'admin_adjustment', 'card_redeem', 'invitation_reward', 'daily_check_in',
            'credit_expired', 'storage_charge', 'storage_purchase', 'credit_purchase', 'first_purchase_bonus'
        ));

COMMENT ON COLUMN user_credit_transactions.transaction_type IS '流水类型：initial_grant、task_charge、task_refund、task_requery_charge、token_charge、admin_adjustment、card_redeem、invitation_reward、daily_check_in、credit_expired、storage_charge、storage_purchase、credit_purchase、first_purchase_bonus';

ALTER TABLE user_credit_transactions
    DROP CONSTRAINT ck_user_credit_transactions_generation_source;

ALTER TABLE user_credit_transactions
    ADD CONSTRAINT ck_user_credit_transactions_generation_source
        CHECK (generation_source IS NULL OR generation_source IN (
            'imagePage', 'videoPage', 'canvas', 'storyboard', 'drama', 'mcpPlugin', 'script', 'comicDrama'
        ));

COMMENT ON COLUMN user_credit_transactions.generation_source IS '生成来源：imagePage、videoPage、canvas、storyboard、drama、mcpPlugin、script、comicDrama；历史流水为空';

ALTER TABLE user_credit_transactions
    ADD COLUMN model_name VARCHAR(200),
    ADD COLUMN input_tokens BIGINT,
    ADD COLUMN output_tokens BIGINT,
    ADD COLUMN cached_tokens BIGINT,
    ADD COLUMN token_estimated BOOLEAN;

COMMENT ON COLUMN user_credit_transactions.model_name IS '文本模型名称（无task_id的Token扣费流水用于归属模型统计）';
COMMENT ON COLUMN user_credit_transactions.input_tokens IS '输入Token数';
COMMENT ON COLUMN user_credit_transactions.output_tokens IS '输出Token数';
COMMENT ON COLUMN user_credit_transactions.cached_tokens IS '缓存命中输入Token数';
COMMENT ON COLUMN user_credit_transactions.token_estimated IS '是否由字符数估算Token';

CREATE INDEX idx_user_credit_transactions_token_charge
    ON user_credit_transactions (user_id, created_at DESC)
    WHERE transaction_type = 'token_charge';
