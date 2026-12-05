ALTER TABLE system_notifications
    ADD COLUMN IF NOT EXISTS notification_type VARCHAR(32) NOT NULL DEFAULT 'announcement',
    ADD COLUMN IF NOT EXISTS banner_action_type VARCHAR(32),
    ADD COLUMN IF NOT EXISTS countdown_end_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_system_notifications_type_status
    ON system_notifications (notification_type, status, published_at DESC);

COMMENT ON COLUMN system_notifications.notification_type IS '通知类型：announcement 系统公告，banner 顶部横幅通知';
COMMENT ON COLUMN system_notifications.banner_action_type IS '横幅跳转类型：trial 试用，recharge 充值';
COMMENT ON COLUMN system_notifications.countdown_end_at IS '横幅倒计时结束时间，为空时不显示倒计时';
