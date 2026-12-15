ALTER TABLE user_credit_transactions DROP CONSTRAINT ck_user_credit_transactions_generation_source;
ALTER TABLE user_credit_transactions ADD CONSTRAINT ck_user_credit_transactions_generation_source
    CHECK (generation_source IS NULL OR generation_source IN
    ('imagePage','videoPage','canvas','storyboard','drama','mcpPlugin','script','comicDrama','ecommerce'));
COMMENT ON COLUMN user_credit_transactions.generation_source IS '生成来源，含电商工具箱 ecommerce，历史流水可为空';

CREATE TABLE ecommerce_tools (
    tool_key varchar(64) PRIMARY KEY,
    version bigint NOT NULL DEFAULT 1,
    settings jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE ecommerce_tools IS '电商工具可发布配置';
COMMENT ON COLUMN ecommerce_tools.tool_key IS '内置工具标识';
COMMENT ON COLUMN ecommerce_tools.version IS '配置版本，用于并发修改与报价校验';
COMMENT ON COLUMN ecommerce_tools.settings IS '名称、开关、模型、内部指令和有序效果模板';
COMMENT ON COLUMN ecommerce_tools.updated_at IS '配置修改时间';
INSERT INTO ecommerce_tools(tool_key,settings) VALUES ('productImage', '{
    "name":"AI 商品主图","description":"上传商品照片，选择摄影风格，生成可用于店铺展示的主图。",
    "enabled":true,"models":[],"defaultModel":"",
    "instruction":"根据参考图制作同一件商品的电商主图。保留商品的形状、材质、实物颜色、包装、商标与文字，不虚构配件、规格、价格和宣传语。画面仅展示该商品，主体完整清晰，留出自然边距。",
    "templates":[
        {"key":"studio","name":"柔光棚拍","instruction":"纯净浅灰背景，大面积柔光，真实接触阴影，居中构图。"},
        {"key":"daylight","name":"自然日光","instruction":"温润木质台面，窗边自然光，浅景深和柔和的植物投影。"},
        {"key":"luxury","name":"轻奢展台","instruction":"深色石材展台，克制的轮廓光，低调高级的商业摄影。"}
    ]}');

CREATE TABLE ecommerce_runs (
    team_id bigint NOT NULL REFERENCES teams(id),
    user_id bigint NOT NULL,
    request_id uuid NOT NULL,
    tool_key varchar(64) NOT NULL REFERENCES ecommerce_tools(tool_key),
    task_id varchar(64) NOT NULL UNIQUE REFERENCES ai_generation_tasks(id) ON DELETE CASCADE,
    inputs jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (team_id,user_id,request_id)
);
COMMENT ON TABLE ecommerce_runs IS '电商生成记录，任务执行及扣费状态由通用任务维护';
COMMENT ON COLUMN ecommerce_runs.team_id IS '发起时团队标识';
COMMENT ON COLUMN ecommerce_runs.user_id IS '操作用户标识';
COMMENT ON COLUMN ecommerce_runs.request_id IS '用户提交标识，用于防重复提交';
COMMENT ON COLUMN ecommerce_runs.tool_key IS '电商工具标识';
COMMENT ON COLUMN ecommerce_runs.task_id IS '生成任务标识';
COMMENT ON COLUMN ecommerce_runs.inputs IS '用户可见输入快照，不含内部指令和签名地址';
COMMENT ON COLUMN ecommerce_runs.created_at IS '提交时间';
CREATE INDEX idx_ecommerce_runs_history ON ecommerce_runs(team_id,user_id,created_at DESC,request_id DESC);
