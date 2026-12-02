ALTER TABLE email_campaigns DROP COLUMN IF EXISTS interval_seconds;
ALTER TABLE email_dispatch_control DROP COLUMN IF EXISTS next_send_at;

COMMENT ON TABLE email_dispatch_control IS '群发派发控制单例，行锁串行分配跨实例并发领取名额';
