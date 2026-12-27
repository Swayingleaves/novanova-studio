-- 1. 云存储手动调整表补充扣减积分与扣款钱包字段。
ALTER TABLE storage_capacity_adjustments
    ADD COLUMN deducted_credits NUMERIC(24,6) NOT NULL DEFAULT 0 CHECK (deducted_credits >= 0),
    ADD COLUMN wallet_team_id BIGINT REFERENCES teams(id);
COMMENT ON COLUMN storage_capacity_adjustments.deducted_credits IS '本次手动调整同步扣减的积分，0表示免费调整';
COMMENT ON COLUMN storage_capacity_adjustments.wallet_team_id IS '本次记录或扣减积分对应的钱包空间标识，零表示平台';

-- 2. 积分流水表新增 storage_adjustment 类型，并仅对该类型允许 0 积分记录。
ALTER TABLE user_credit_transactions
    DROP CONSTRAINT IF EXISTS ck_user_credit_transactions_type;
ALTER TABLE user_credit_transactions
    ADD CONSTRAINT ck_user_credit_transactions_type
        CHECK (transaction_type IN (
            'initial_grant', 'task_charge', 'task_refund', 'task_requery_charge', 'token_charge',
            'task_token_refund', 'task_token_charge',
            'admin_adjustment', 'card_redeem', 'invitation_reward', 'daily_check_in',
            'credit_expired', 'storage_charge', 'storage_purchase', 'storage_adjustment',
            'credit_purchase', 'first_purchase_bonus'
        ));
COMMENT ON COLUMN user_credit_transactions.transaction_type IS '流水类型：initial_grant、task_charge、task_refund、task_requery_charge、token_charge、task_token_refund、task_token_charge、admin_adjustment、card_redeem、invitation_reward、daily_check_in、credit_expired、storage_charge、storage_purchase、storage_adjustment、credit_purchase、first_purchase_bonus';

ALTER TABLE user_credit_transactions
    DROP CONSTRAINT IF EXISTS ck_user_credit_transactions_amount;
ALTER TABLE user_credit_transactions
    ADD CONSTRAINT ck_user_credit_transactions_amount
        CHECK (change_amount <> 0 OR transaction_type = 'storage_adjustment');
COMMENT ON COLUMN user_credit_transactions.change_amount IS '积分变动值，正数增加、负数扣减；storage_adjustment 免费调整时允许为 0';

-- 3. 系统通知表支持定向发给单个用户的个人通知，并确保团队继承全局公告模式下仍可读写本空间的个人通知。
ALTER TABLE system_notifications
    ADD COLUMN target_user_id BIGINT REFERENCES users(id);
COMMENT ON COLUMN system_notifications.target_user_id IS '定向通知目标用户ID，为空表示全员或团队公告/横幅';

CREATE INDEX idx_system_notifications_target_user
    ON system_notifications(team_id, target_user_id, published_at DESC)
    WHERE target_user_id IS NOT NULL;

CREATE POLICY personal_notification_select ON system_notifications
    FOR SELECT
    USING (target_user_id IS NOT NULL AND team_id = current_team_id());
CREATE POLICY personal_notification_insert ON system_notifications
    FOR INSERT
    WITH CHECK (target_user_id IS NOT NULL AND team_id = current_team_id());
