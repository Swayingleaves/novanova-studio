CREATE TABLE platform_creation_composer_configs (
    module_key VARCHAR(32) PRIMARY KEY,
    default_creation_mode VARCHAR(16) NOT NULL DEFAULT 'agent',
    items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_platform_creation_composer_configs_module_key
        CHECK (module_key IN ('image', 'video', 'homepage')),
    CONSTRAINT ck_platform_creation_composer_configs_default_mode
        CHECK (default_creation_mode IN ('agent', 'chat'))
);

COMMENT ON TABLE platform_creation_composer_configs IS '平台全局 AI 对话框组件配置，按模块控制组件显隐、左侧工具栏排序及隐藏模式切换后的默认锁定模式';
COMMENT ON COLUMN platform_creation_composer_configs.module_key IS '对话框所属模块标识：image图片页、video视频页、homepage首页';
COMMENT ON COLUMN platform_creation_composer_configs.default_creation_mode IS '隐藏 Agent/Chat 切换按钮后强制使用的默认模式：agent智能体、chat直接生成';
COMMENT ON COLUMN platform_creation_composer_configs.items_json IS '组件配置 JSON 数组，元素包含 componentKey、enabled 与 sortOrder';
COMMENT ON COLUMN platform_creation_composer_configs.created_at IS '创建时间';
COMMENT ON COLUMN platform_creation_composer_configs.updated_at IS '更新时间';
