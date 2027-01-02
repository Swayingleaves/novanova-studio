-- 新增音频模型多维计费配置字段（按次/按秒/按Token/按万字符及最低预扣）
ALTER TABLE platform_ai_model_configs
    ADD COLUMN IF NOT EXISTS audio_billing_configuration JSONB;

COMMENT ON COLUMN platform_ai_model_configs.audio_billing_configuration IS '音频模型计费配置（JSONB：按次/按秒/按Token/按万字符及最低预扣）';
