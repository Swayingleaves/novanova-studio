ALTER TABLE user_ai_model_configs DROP CONSTRAINT IF EXISTS ck_user_ai_model_configs_reasoning_effort;
ALTER TABLE user_ai_model_configs ALTER COLUMN reasoning_effort SET DEFAULT 'default';
ALTER TABLE user_ai_model_configs ADD CONSTRAINT ck_user_ai_model_configs_reasoning_effort CHECK (reasoning_effort IN ('default', 'low', 'medium', 'high', 'max'));
COMMENT ON COLUMN user_ai_model_configs.reasoning_effort IS '文本模型思考强度：default、low、medium、high、max';

ALTER TABLE platform_ai_model_configs DROP CONSTRAINT IF EXISTS ck_platform_ai_model_configs_reasoning_effort;
ALTER TABLE platform_ai_model_configs ALTER COLUMN reasoning_effort SET DEFAULT 'default';
ALTER TABLE platform_ai_model_configs ADD CONSTRAINT ck_platform_ai_model_configs_reasoning_effort CHECK (reasoning_effort IN ('default', 'low', 'medium', 'high', 'max'));
COMMENT ON COLUMN platform_ai_model_configs.reasoning_effort IS '文本模型思考强度：default、low、medium、high、max';
