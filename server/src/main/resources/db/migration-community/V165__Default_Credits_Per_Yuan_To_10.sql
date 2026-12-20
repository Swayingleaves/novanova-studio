ALTER TABLE platform_ai_channels
    ALTER COLUMN credits_per_yuan SET DEFAULT 10;

UPDATE platform_ai_channels
SET credits_per_yuan = 10
WHERE credits_per_yuan = 100
  AND catalog_snapshot IS NULL;

COMMENT ON COLUMN platform_ai_channels.credits_per_yuan IS '官方渠道人民币换算积分比例：每 1 元对应多少积分，默认 10';
