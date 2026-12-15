INSERT INTO ecommerce_tools(tool_key,settings) VALUES ('imageSet','{
    "name":"商品套图","description":"快速上新、专业营销或自定义图片组合。",
    "enabled":true,"models":[],"defaultModel":"",
    "instruction":"为第一组照片中的同一件商品创作一张电商图片。保持结构、包装、品牌、标签和颜色，避免虚构价格、功效、规格、配件。只输出单张，不拼图。多图之间保持统一美术风格。",
    "templates":[
        {"key":"clean","name":"简约清透","instruction":"柔和漫射光，干净的低饱和背景，真实接触阴影。"},
        {"key":"natural","name":"自然生活","instruction":"自然窗光、柔和材质，生活化陈列。"},
        {"key":"premium","name":"质感展台","instruction":"以明暗对比和轮廓光表现产品质感。"}
    ]}');

CREATE TABLE ecommerce_image_sets (
    set_id uuid PRIMARY KEY,
    team_id bigint NOT NULL REFERENCES teams(id),
    user_id bigint NOT NULL,
    plan jsonb NOT NULL,
    selected_attempt integer,
    stopped boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE ecommerce_image_sets IS '单件商品套图的不可变方案与主视觉确认状态';
COMMENT ON COLUMN ecommerce_image_sets.set_id IS '套图标识，同时作为创建请求的去重标识';
COMMENT ON COLUMN ecommerce_image_sets.team_id IS '创建时所在团队';
COMMENT ON COLUMN ecommerce_image_sets.user_id IS '方案创建者';
COMMENT ON COLUMN ecommerce_image_sets.plan IS '商品快照、图片用途、比例、顺序、模型、主视觉位置及公开参数';
COMMENT ON COLUMN ecommerce_image_sets.selected_attempt IS '已确认的主视觉尝试序号，确认后不可变';
COMMENT ON COLUMN ecommerce_image_sets.stopped IS '是否停止后续提交，不覆盖已完成任务';
COMMENT ON COLUMN ecommerce_image_sets.created_at IS '套图创建时间';
CREATE INDEX idx_ecommerce_image_sets_owner ON ecommerce_image_sets(team_id,user_id,created_at DESC,set_id DESC);

CREATE TABLE ecommerce_image_set_attempts (
    set_id uuid NOT NULL REFERENCES ecommerce_image_sets(set_id) ON DELETE CASCADE,
    position integer NOT NULL CHECK(position > 0),
    attempt integer NOT NULL CHECK(attempt > 0),
    request_id uuid NOT NULL UNIQUE,
    task_id varchar(64) UNIQUE REFERENCES ai_generation_tasks(id) ON DELETE SET NULL,
    white_key varchar(500),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(set_id,position,attempt)
);
COMMENT ON TABLE ecommerce_image_set_attempts IS '套图分项历史，模型任务随通用任务事务写入，本地白底图单独保存素材标识';
COMMENT ON COLUMN ecommerce_image_set_attempts.set_id IS '所属套图';
COMMENT ON COLUMN ecommerce_image_set_attempts.position IS '图片在方案中的位置，从一开始';
COMMENT ON COLUMN ecommerce_image_set_attempts.attempt IS '此位置的尝试序号，从一开始';
COMMENT ON COLUMN ecommerce_image_set_attempts.request_id IS '分项提交去重标识';
COMMENT ON COLUMN ecommerce_image_set_attempts.task_id IS '模型任务标识，任务清理后保留原位置及序号';
COMMENT ON COLUMN ecommerce_image_set_attempts.white_key IS '本地白底图授权素材标识';
COMMENT ON COLUMN ecommerce_image_set_attempts.created_at IS '分项提交时间';
