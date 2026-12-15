INSERT INTO ecommerce_tools(tool_key,settings) VALUES
('retouch', '{
    "name":"商品精修","description":"改善商品光影和表面质感，局部修饰可使用手涂选区。",
    "enabled":true,"models":[],"defaultModel":"",
    "instruction":"精修第一张实拍商品图。维持原始构图、背景、商品轮廓、真实颜色、品牌和标签文字，其他图片仅用于核对细节。",
    "templates":[
        {"key":"clean","name":"清洁修饰","instruction":"清除表面灰尘与污渍，保留材质纹理。"},
        {"key":"light","name":"柔和补光","instruction":"提亮暗部，减轻硬阴影，避免过曝。"},
        {"key":"texture","name":"增强质感","instruction":"增强微反差，保留自然高光，避免过度锐化。"}
    ]}'),
('studio', '{
    "name":"商品摄影棚","description":"选择拍摄场景，调整镜头、灯光和陈列方式。",
    "enabled":true,"models":[],"defaultModel":"",
    "instruction":"为同一件商品拍摄商业场景图，保持商品真实材质、比例、颜色、品牌及包装文字。不要增添其他商品、广告语或水印。用户指定的摄影参数优先于场景默认值。",
    "templates":[
        {"key":"studio","name":"无影棚","instruction":"简约浅灰无缝摄影台，柔光箱照明。"},
        {"key":"daylight","name":"居家窗边","instruction":"明亮家居台面，自然侧光，远景虚化。"},
        {"key":"luxury","name":"暗调展台","instruction":"深灰石材展台，侧逆光勾勒边缘。"}
    ]}'),
('recolor', '{
    "name":"商品换色","description":"指定目标色与换色部位，保留商品纹理。",
    "enabled":true,"models":[],"defaultModel":"",
    "instruction":"只改变第一张图中指定商品部位的颜色，维持原构图、背景、光照、材质纹理、商标与文字。其他商品图用于核对结构。",
    "templates":[
        {"key":"body","name":"主体换色","instruction":"修改商品主体，排除配件与标识。"},
        {"key":"detail","name":"指定部位","instruction":"仅修改用户描述的局部，保持其他部分原色。"}
    ]}'),
('referenceDesign', '{
    "name":"参考图仿做","description":"分开上传商品图与设计参考图，选择需要借鉴的设计元素。",
    "enabled":true,"models":[],"defaultModel":"",
    "instruction":"根据商品照片重新设计电商图。商品、包装、商标及标签必须以商品照片为准。最后一张是设计参考图，绝不移植其中的商品。仅借鉴用户明确勾选的元素，排除未勾选的文字、标识与版式。",
    "templates":[
        {"key":"faithful","name":"贴近参考","instruction":"尽量贴近已选设计特征。"},
        {"key":"inspired","name":"自由演绎","instruction":"在已选设计方向下做原创变化。"}
    ]}');

CREATE INDEX idx_ecommerce_runs_tool_history ON ecommerce_runs(team_id,user_id,tool_key,created_at DESC,request_id DESC);
CREATE TABLE ecommerce_products (
    product_id uuid PRIMARY KEY,
    team_id bigint NOT NULL REFERENCES teams(id),
    user_id bigint NOT NULL,
    version bigint NOT NULL DEFAULT 1,
    profile jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE ecommerce_products IS '用户主动保存的电商商品资料';
COMMENT ON COLUMN ecommerce_products.product_id IS '商品唯一标识';
COMMENT ON COLUMN ecommerce_products.team_id IS '保存时所在团队';
COMMENT ON COLUMN ecommerce_products.user_id IS '商品资料所有者';
COMMENT ON COLUMN ecommerce_products.version IS '并发编辑版本号';
COMMENT ON COLUMN ecommerce_products.profile IS '商品资料、商品图和品牌标志素材标识';
COMMENT ON COLUMN ecommerce_products.created_at IS '建档时间';
COMMENT ON COLUMN ecommerce_products.updated_at IS '最后保存时间';
CREATE INDEX idx_ecommerce_products_owner ON ecommerce_products(team_id,user_id,updated_at DESC,product_id DESC);
