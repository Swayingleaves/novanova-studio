ALTER TABLE platform_ai_channels
    ADD COLUMN evolink_cost_settlement_enabled BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN platform_ai_channels.evolink_cost_settlement_enabled IS 'Evolink渠道是否按上游返回的usage.cost.cny对图片与视频任务执行多退少补结算，默认关闭';
