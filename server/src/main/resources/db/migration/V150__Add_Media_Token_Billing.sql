-- 图片与视频按Token计费支持：允许Token结算补扣产生负余额，新增多退少补流水类型

ALTER TABLE user_credit_accounts
    DROP CONSTRAINT IF EXISTS ck_user_credit_accounts_balance;

COMMENT ON COLUMN user_credit_accounts.credit_balance IS '当前可用积分（支持Token结算补扣欠费为负数，后续充值自动抵扣）';

ALTER TABLE user_credit_transactions
    DROP CONSTRAINT IF EXISTS ck_user_credit_transactions_type;

ALTER TABLE user_credit_transactions
    ADD CONSTRAINT ck_user_credit_transactions_type
        CHECK (transaction_type IN (
            'initial_grant', 'task_charge', 'task_refund', 'task_requery_charge', 'token_charge',
            'task_token_refund', 'task_token_charge',
            'admin_adjustment', 'card_redeem', 'invitation_reward', 'daily_check_in',
            'credit_expired', 'storage_charge', 'storage_purchase', 'credit_purchase', 'first_purchase_bonus'
        ));

COMMENT ON COLUMN user_credit_transactions.transaction_type IS '流水类型：initial_grant、task_charge、task_refund、task_requery_charge、token_charge、task_token_refund、task_token_charge、admin_adjustment、card_redeem、invitation_reward、daily_check_in、credit_expired、storage_charge、storage_purchase、credit_purchase、first_purchase_bonus';
