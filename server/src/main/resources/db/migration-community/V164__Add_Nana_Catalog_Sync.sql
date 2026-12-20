ALTER TABLE platform_ai_channels
    ADD COLUMN credits_per_yuan NUMERIC(18, 6) NOT NULL DEFAULT 100,
    ADD COLUMN price_multiplier NUMERIC(18, 6) NOT NULL DEFAULT 1,
    ADD COLUMN price_rounding_mode VARCHAR(16) NOT NULL DEFAULT 'round',
    ADD COLUMN price_rounding_scale INTEGER NOT NULL DEFAULT 2,
    ADD COLUMN auto_sync_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN sync_interval_minutes INTEGER NOT NULL DEFAULT 5,
    ADD COLUMN catalog_version VARCHAR(128),
    ADD COLUMN pending_catalog_version VARCHAR(128),
    ADD COLUMN catalog_snapshot TEXT,
    ADD COLUMN last_synced_at TIMESTAMPTZ,
    ADD COLUMN last_sync_status VARCHAR(32) NOT NULL DEFAULT 'idle',
    ADD COLUMN last_sync_error TEXT,
    ADD CONSTRAINT ck_platform_ai_channels_credits_per_yuan CHECK (credits_per_yuan >= 0),
    ADD CONSTRAINT ck_platform_ai_channels_price_multiplier CHECK (price_multiplier >= 0),
    ADD CONSTRAINT ck_platform_ai_channels_price_rounding_mode CHECK (price_rounding_mode IN ('ceil', 'round', 'none')),
    ADD CONSTRAINT ck_platform_ai_channels_price_rounding_scale CHECK (price_rounding_scale BETWEEN 0 AND 6),
    ADD CONSTRAINT ck_platform_ai_channels_sync_interval_minutes CHECK (sync_interval_minutes >= 1),
    ADD CONSTRAINT ck_platform_ai_channels_last_sync_status CHECK (last_sync_status IN ('idle', 'success', 'failed'));

COMMENT ON COLUMN platform_ai_channels.credits_per_yuan IS '官方渠道人民币换算积分比例：每 1 元对应多少积分';
COMMENT ON COLUMN platform_ai_channels.price_multiplier IS '官方渠道价格加价倍率，默认 1.0';
COMMENT ON COLUMN platform_ai_channels.price_rounding_mode IS '官方渠道积分换算取整方式：ceil向上取整、round四舍五入、none保留原精度';
COMMENT ON COLUMN platform_ai_channels.price_rounding_scale IS '官方渠道积分换算保留小数位数（0到6）';
COMMENT ON COLUMN platform_ai_channels.auto_sync_enabled IS '是否开启官方目录远程自动同步';
COMMENT ON COLUMN platform_ai_channels.sync_interval_minutes IS '官方目录远程自动同步探测间隔（分钟）';
COMMENT ON COLUMN platform_ai_channels.catalog_version IS '已应用的官方目录 SHA-256 版本号';
COMMENT ON COLUMN platform_ai_channels.pending_catalog_version IS '检测到但尚未应用的远程新目录版本号';
COMMENT ON COLUMN platform_ai_channels.catalog_snapshot IS '最近一次成功拉取的官方目录 JSON 快照';
COMMENT ON COLUMN platform_ai_channels.last_synced_at IS '最近一次成功同步或版本探测时间';
COMMENT ON COLUMN platform_ai_channels.last_sync_status IS '最近一次同步状态：idle空闲、success成功、failed失败';
COMMENT ON COLUMN platform_ai_channels.last_sync_error IS '最近一次同步失败错误信息';

ALTER TABLE platform_ai_model_configs
    ADD COLUMN follow_official_sync BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN official_sync_status VARCHAR(32) NOT NULL DEFAULT 'manual',
    ADD COLUMN official_synced_at TIMESTAMPTZ,
    ADD CONSTRAINT ck_platform_ai_model_configs_official_sync_status CHECK (official_sync_status IN ('synced', 'unavailable', 'removed', 'manual'));

COMMENT ON COLUMN platform_ai_model_configs.follow_official_sync IS '是否跟随官方中转站远程更新（存量模型默认关闭以保护手工配置）';
COMMENT ON COLUMN platform_ai_model_configs.official_sync_status IS '官方同步状态：synced已同步、unavailable不可用、removed已下架、manual手动锁定';
COMMENT ON COLUMN platform_ai_model_configs.official_synced_at IS '最近一次跟随官方目录同步的时间';
