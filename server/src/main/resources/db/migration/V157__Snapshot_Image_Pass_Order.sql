ALTER TABLE credit_purchase_orders ADD COLUMN image_pass_snapshot JSONB;
COMMENT ON COLUMN credit_purchase_orders.image_pass_snapshot IS '下单时的畅享卡商品快照，包含有效天数、每日上限、模型和分辨率限制';
