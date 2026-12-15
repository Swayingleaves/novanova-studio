-- 已支付的不同权益可以依次生效。采用左闭右开区间，同一时刻只允许一张卡可用。
DROP INDEX uk_user_image_passes_active_user;
ALTER TABLE user_image_passes ADD CONSTRAINT ck_image_pass_time CHECK (starts_at < expires_at);
ALTER TABLE user_image_passes ADD CONSTRAINT ex_user_image_passes_no_overlap
    EXCLUDE USING gist (int8range(user_id, user_id, '[]') WITH &&, tstzrange(starts_at, expires_at, '[)') WITH &&)
    WHERE (status = 'active');
CREATE INDEX idx_user_image_passes_schedule ON user_image_passes(user_id, expires_at DESC) WHERE status = 'active';
COMMENT ON COLUMN user_image_passes.status IS '权益状态，active 按起止时间判定待生效或生效中，expired 已过期，revoked 已撤销';
