INSERT INTO ecommerce_tools(tool_key,settings) VALUES ('poster','{
    "name":"营销海报","description":"分层编辑商品图、标题、价格及品牌标志，也可生成海报底图或整图。",
    "enabled":true,"models":[],"defaultModel":"",
    "instruction":"基于同一件商品的照片制作电商营销视觉，突出商品本身，保留原始包装、颜色、材质、标签及比例。不得虚构功效、价格、折扣、认证或配件。",
    "templates":[
        {"key":"launch","name":"新品发布","instruction":"简洁明快的新品视觉，以自然侧光突出质感，画面上方留白。"},
        {"key":"sale","name":"限时特惠","instruction":"醒目的红色促销陈列，色彩有层次，底部留出横向区域。"},
        {"key":"catalog","name":"品牌画册","instruction":"材质细腻的低饱和画册风格，商品靠右，左侧有充足留白。"}
    ]}');

CREATE TABLE ecommerce_poster_drafts (
    draft_id uuid PRIMARY KEY,
    team_id bigint NOT NULL REFERENCES teams(id),
    user_id bigint NOT NULL,
    version bigint NOT NULL DEFAULT 1,
    name varchar(100) NOT NULL,
    document jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE ecommerce_poster_drafts IS '电商营销海报分层草稿';
COMMENT ON COLUMN ecommerce_poster_drafts.draft_id IS '草稿唯一标识';
COMMENT ON COLUMN ecommerce_poster_drafts.team_id IS '保存时所在团队';
COMMENT ON COLUMN ecommerce_poster_drafts.user_id IS '草稿所有者';
COMMENT ON COLUMN ecommerce_poster_drafts.version IS '保存和删除时检查的并发版本号';
COMMENT ON COLUMN ecommerce_poster_drafts.name IS '草稿名称';
COMMENT ON COLUMN ecommerce_poster_drafts.document IS '画布尺寸、底色、版式、底图及标志素材标识、按绘制顺序排列的图层';
COMMENT ON COLUMN ecommerce_poster_drafts.created_at IS '首次保存时间';
COMMENT ON COLUMN ecommerce_poster_drafts.updated_at IS '最后保存时间';
CREATE INDEX idx_ecommerce_poster_owner ON ecommerce_poster_drafts(team_id,user_id,updated_at DESC,draft_id DESC);
