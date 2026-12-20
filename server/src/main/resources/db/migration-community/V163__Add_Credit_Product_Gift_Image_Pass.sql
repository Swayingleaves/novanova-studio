-- 积分商品支持关联赠送生图畅享卡，并允许积分购买订单携带随单附赠的生图畅享卡快照。
ALTER TABLE credit_products
    ADD COLUMN gift_image_pass_product_id BIGINT REFERENCES image_pass_products(id);

COMMENT ON COLUMN credit_products.gift_image_pass_product_id IS '购买该积分商品时附赠的生图畅享卡商品标识，为空表示不赠送';

ALTER TABLE credit_purchase_orders DROP CONSTRAINT ck_credit_purchase_orders_product_ref;
ALTER TABLE credit_purchase_orders
    ADD CONSTRAINT ck_credit_purchase_orders_product_ref CHECK (
        (product_type = 'credit' AND product_id IS NOT NULL AND credits > 0)
        OR
        (product_type = 'image_pass' AND image_pass_product_id IS NOT NULL AND product_id IS NULL AND credits >= 0)
    );

COMMENT ON COLUMN credit_purchase_orders.image_pass_product_id IS '下单时选择或随积分商品附赠的生图畅享卡商品标识';
COMMENT ON COLUMN credit_purchase_orders.product_name IS '下单时的生图畅享卡商品名称快照（直购或随积分商品附赠）';
COMMENT ON COLUMN credit_purchase_orders.image_pass_snapshot IS '下单时的生图畅享卡商品快照（直购或随积分商品附赠），包含有效天数、每日上限、模型和分辨率限制';
