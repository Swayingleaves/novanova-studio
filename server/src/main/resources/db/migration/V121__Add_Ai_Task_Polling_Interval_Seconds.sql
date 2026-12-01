ALTER TABLE platform_timeout_settings
    ADD COLUMN IF NOT EXISTS ai_task_polling_interval_seconds INTEGER NOT NULL DEFAULT 5;

COMMENT ON COLUMN platform_timeout_settings.ai_task_polling_interval_seconds IS '异步AI任务查询结果的轮询间隔秒数（供应商轮询、任务等待、视频合成恢复和前端状态查询共享），取值 1-300';
