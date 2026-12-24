ALTER TABLE platform_ai_model_configs
    ADD COLUMN evolink_quality_as_resolution BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN platform_ai_model_configs.evolink_quality_as_resolution IS 'Evolink图片模型是否将quality字段直接作为分辨率档位传递（1K/2K/4K/8K）且不发送resolution字段；默认关闭（false），此时quality作为渲染质量（缺省high）并正常发送resolution字段';
