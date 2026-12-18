ALTER TABLE user_credit_transactions DROP CONSTRAINT ck_user_credit_transactions_generation_source;
ALTER TABLE user_credit_transactions ADD CONSTRAINT ck_user_credit_transactions_generation_source
    CHECK (generation_source IS NULL OR generation_source IN
    ('imagePage','videoPage','canvas','storyboard','drama','mcpPlugin','script','comicDrama','ecommerce','viralClone'));
COMMENT ON COLUMN user_credit_transactions.generation_source IS '生成来源，含电商工具箱 ecommerce 与爆款复刻 viralClone，历史流水可为空';

CREATE TABLE viral_clone_tools (
    tool_key varchar(64) PRIMARY KEY,
    version bigint NOT NULL DEFAULT 1,
    settings jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE viral_clone_tools IS '爆款复刻工作流模式配置及效果模板';
COMMENT ON COLUMN viral_clone_tools.tool_key IS '内置复刻模式标识';
COMMENT ON COLUMN viral_clone_tools.version IS '配置乐观锁版本号';
COMMENT ON COLUMN viral_clone_tools.settings IS '模式名称、开关、分析/生图/生视频模型、时长镜头上限、系统指令与模板列表';
COMMENT ON COLUMN viral_clone_tools.updated_at IS '配置更新时间';

INSERT INTO viral_clone_tools(tool_key, settings) VALUES
('singleShot', '{
    "name": "短视频一镜复刻",
    "description": "上传 15 秒内参考爆款短视频，智能拆解动作与运镜，替换人物后一镜完整复刻。",
    "enabled": true,
    "analysisModel": "",
    "imageModels": [],
    "defaultImageModel": "",
    "videoModels": [],
    "defaultVideoModel": "",
    "maxDurationSeconds": 15,
    "maxShots": 1,
    "instruction": "严格参考原视频单镜头的构图、景别、光影色调、机位运动和主体动作节奏进行复刻；若提供替换人物或商品图，须保持其面部五官、发型服饰与产品外观一致，无缝融入原场景。",
    "templates": [
        {"key": "faithful", "name": "高保真原片复刻", "category": "通用", "description": "最大程度还原原视频运镜、光影和动作节奏", "instruction": "忠实还原原视频的构图比例、镜头推进节奏、光线氛围与肢体动作幅度，仅对指定替换的主体进行自然换脸或换装融合。", "coverUrl": ""},
        {"key": "cinematic", "name": "电影感质感升级", "category": "质感", "description": "保留原镜头编排，提升胶片光影与皮肤纹理", "instruction": "延续原视频机位与动作逻辑，升级为电影级柔和主光与轮廓光，增强皮肤细节与景深层次。", "coverUrl": ""},
        {"key": "vibrant", "name": "高饱和网感吸睛", "category": "爆款", "description": "强化色彩对比与明快节奏，适配短视频信息流", "instruction": "保持原动作与主体布局，增强整体通透度与暖色调活力感，使画面在移动端首屏更具点击吸引力。", "coverUrl": ""}
    ]
}'),
('multiShot', '{
    "name": "多镜头全片复刻",
    "description": "自动识别长视频分镜切点，逐镜生成替换首帧与动态视频，并自动拼接合成成片。",
    "enabled": true,
    "analysisModel": "",
    "imageModels": [],
    "defaultImageModel": "",
    "videoModels": [],
    "defaultVideoModel": "",
    "maxDurationSeconds": 60,
    "maxShots": 12,
    "instruction": "按多镜头短片结构复刻全片叙事节奏。保持各镜头之间人物外貌、服装、场景色调与时间连贯性一致，准确还原每个分镜的转场方式、镜头景别与动作衔接。",
    "templates": [
        {"key": "storyline", "name": "叙事剧情复刻", "category": "剧情", "description": "保持多镜头角色连贯性与情绪递进", "instruction": "确保跨镜头人物五官、服装和环境光线高度统一，重点还原剧情冲突节点与情绪特写。", "coverUrl": ""},
        {"key": "fastCut", "name": "卡点快剪混剪", "category": "节奏", "description": "突出强节奏镜头切换与动感运镜", "instruction": "强化每个镜头开头的视觉冲击力与运镜连贯性，适配强节奏 BGM 卡点复刻。", "coverUrl": ""},
        {"key": "vlog", "name": "生活 Vlog 纪实", "category": "日常", "description": "自然手持感与真实环境光影还原", "instruction": "保持手持呼吸感与真实自然光影，避免过度棚拍修图感，突出真实探店或日常分享氛围。", "coverUrl": ""}
    ]
}'),
('characterSwap', '{
    "name": "人物换角复刻",
    "description": "保留原视频场景、服饰姿态与运镜动作，将视频主体精准替换为指定角色形象。",
    "enabled": true,
    "analysisModel": "",
    "imageModels": [],
    "defaultImageModel": "",
    "videoModels": [],
    "defaultVideoModel": "",
    "maxDurationSeconds": 15,
    "maxShots": 1,
    "instruction": "以替换人物参考图作为绝对外貌基准，保持原视频的场景背景、镜头角度、光影方向和肢体姿态动作不变，实现自然无违和的人物换角与姿态迁移。",
    "templates": [
        {"key": "faceAndStyle", "name": "全貌精准换角", "category": "人物", "description": "同步迁移参考人物五官、发型与气质", "instruction": "完整保留参考人物的五官特征、发型与肤色质感，使其自然承接原视频动作与表情幅度。", "coverUrl": ""},
        {"key": "fashionLook", "name": "达人穿搭出镜", "category": "穿搭", "description": "突出人物全身比例与服装穿搭展示", "instruction": "在换角同时保持人物身材比例自然与服装褶皱质感真实，适配街拍与试穿秀场景。", "coverUrl": ""}
    ]
}'),
('productPromo', '{
    "name": "商品带货复刻",
    "description": "复刻爆款带货视频脚本与演示动作，联动商品图打造高转化种草短视频。",
    "enabled": true,
    "analysisModel": "",
    "imageModels": [],
    "defaultImageModel": "",
    "videoModels": [],
    "defaultVideoModel": "",
    "maxDurationSeconds": 15,
    "maxShots": 1,
    "instruction": "围绕替换商品图展开带货展示复刻。严格保留商品包装结构、材质、颜色、品牌标志及可读文字，不虚构商品配件或参数，自然结合手部拿取、展示或使用动作。",
    "templates": [
        {"key": "unboxDemo", "name": "开箱展示种草", "category": "带货", "description": "突出商品特写、手持展示与使用场景", "instruction": "前置商品清晰构图与高光质感，还原主播手持展示与推近特写运镜，凸显核心卖点。", "coverUrl": ""},
        {"key": "lifestyleUse", "name": "生活场景植入", "category": "场景", "description": "真实居家/办公环境自然使用种草", "instruction": "以真实生活使用状态呈现商品与人物交互，光线柔和自然，增强可信度与代入感。", "coverUrl": ""}
    ]
}'),
('talkingHead', '{
    "name": "口播数字人复刻",
    "description": "复刻爆款口播表情、手势与景别构图，支持替换出镜人并按改写台词生成口播视频。",
    "enabled": true,
    "analysisModel": "",
    "imageModels": [],
    "defaultImageModel": "",
    "videoModels": [],
    "defaultVideoModel": "",
    "maxDurationSeconds": 15,
    "maxShots": 1,
    "instruction": "重点复刻口播镜头的景别、机位高度、人物微表情、自然手势交互与主播气场；若用户提供新台词或音色风格，在视频提示词中准确编排对应口型说话状态与情绪起伏。",
    "templates": [
        {"key": "knowledgeShare", "name": "干货知识口播", "category": "口播", "description": "稳重清晰的中近景口播与适度手势", "instruction": "采用中近景稳定机位，突出清晰眼神交流、自信从容的讲解神态与自然手部配合动作。", "coverUrl": ""},
        {"key": "emotionalHook", "name": "强情绪吸睛开头", "category": "口播", "description": "前 3 秒强反差表情与贴脸推镜感", "instruction": "强化开场神态张力、手势强调与镜头微推进节奏，提升口播前几秒的留存吸引力。", "coverUrl": ""}
    ]
}');

CREATE TABLE viral_clone_personas (
    persona_id uuid PRIMARY KEY,
    team_id bigint NOT NULL REFERENCES teams(id),
    user_id bigint NOT NULL,
    version bigint NOT NULL DEFAULT 1,
    profile jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE viral_clone_personas IS '爆款复刻专属角色档案表';
COMMENT ON COLUMN viral_clone_personas.persona_id IS '角色档案唯一标识';
COMMENT ON COLUMN viral_clone_personas.team_id IS '所属团队标识';
COMMENT ON COLUMN viral_clone_personas.user_id IS '创建者用户标识';
COMMENT ON COLUMN viral_clone_personas.version IS '并发编辑版本号';
COMMENT ON COLUMN viral_clone_personas.profile IS '角色名称、性别、外貌特征、口播风格及参考图存储键';
COMMENT ON COLUMN viral_clone_personas.created_at IS '创建时间';
COMMENT ON COLUMN viral_clone_personas.updated_at IS '更新时间';
CREATE INDEX idx_viral_clone_personas_owner ON viral_clone_personas(team_id, user_id, updated_at DESC, persona_id DESC);

CREATE TABLE viral_clone_jobs (
    id varchar(64) PRIMARY KEY,
    team_id bigint NOT NULL REFERENCES teams(id),
    user_id bigint NOT NULL,
    storage_id_snapshot varchar(64),
    request_id uuid NOT NULL,
    tool_key varchar(64) NOT NULL REFERENCES viral_clone_tools(tool_key),
    status varchar(32) NOT NULL,
    pause_at_checkpoints boolean NOT NULL DEFAULT false,
    audio_strategy varchar(24) NOT NULL DEFAULT 'native',
    inputs jsonb NOT NULL,
    analysis_task_id varchar(64),
    analysis_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
    result_data jsonb NOT NULL DEFAULT '{}'::jsonb,
    progress integer NOT NULL DEFAULT 0,
    error_message text NOT NULL DEFAULT '',
    lease_expires_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (team_id, user_id, request_id)
);
COMMENT ON TABLE viral_clone_jobs IS '爆款复刻主工作流任务表';
COMMENT ON COLUMN viral_clone_jobs.id IS '工作流任务唯一标识';
COMMENT ON COLUMN viral_clone_jobs.team_id IS '发起时所属团队标识';
COMMENT ON COLUMN viral_clone_jobs.user_id IS '发起用户标识';
COMMENT ON COLUMN viral_clone_jobs.storage_id_snapshot IS '创建时对象存储配置快照标识';
COMMENT ON COLUMN viral_clone_jobs.request_id IS '幂等请求标识，防止重复提交';
COMMENT ON COLUMN viral_clone_jobs.tool_key IS '使用的复刻模式标识';
COMMENT ON COLUMN viral_clone_jobs.status IS '任务状态：pending/analyzing/waitingScript/generatingFrames/waitingFrames/generatingVideos/composing/success/failed/canceled';
COMMENT ON COLUMN viral_clone_jobs.pause_at_checkpoints IS '是否在脚本与首帧图节点暂停等待用户确认';
COMMENT ON COLUMN viral_clone_jobs.audio_strategy IS '音频处理策略：native/keepSource/mute';
COMMENT ON COLUMN viral_clone_jobs.inputs IS '原视频、人物/商品替换素材、模板、模型及规格参数快照';
COMMENT ON COLUMN viral_clone_jobs.analysis_task_id IS '视频拆解多模态文本任务标识';
COMMENT ON COLUMN viral_clone_jobs.analysis_summary IS '全片风格、镜头节奏、台词摘要及拆解元数据';
COMMENT ON COLUMN viral_clone_jobs.result_data IS '最终成片存储键、尺寸、时长、封面与生成轨信息';
COMMENT ON COLUMN viral_clone_jobs.progress IS '总体执行进度百分比 0-100';
COMMENT ON COLUMN viral_clone_jobs.error_message IS '失败或提示信息';
COMMENT ON COLUMN viral_clone_jobs.lease_expires_at IS '后台工作流执行租约过期时间';
COMMENT ON COLUMN viral_clone_jobs.created_at IS '任务创建时间';
COMMENT ON COLUMN viral_clone_jobs.updated_at IS '任务最后更新时间';
CREATE INDEX idx_viral_clone_jobs_owner ON viral_clone_jobs(team_id, user_id, tool_key, created_at DESC, id DESC);
CREATE INDEX idx_viral_clone_jobs_recovery ON viral_clone_jobs(status, lease_expires_at);
CREATE TRIGGER capture_task_resources BEFORE INSERT ON viral_clone_jobs FOR EACH ROW EXECUTE FUNCTION capture_task_resources();

CREATE TABLE viral_clone_shots (
    job_id varchar(64) NOT NULL REFERENCES viral_clone_jobs(id) ON DELETE CASCADE,
    shot_index integer NOT NULL CHECK (shot_index > 0),
    start_ms integer NOT NULL DEFAULT 0,
    end_ms integer NOT NULL DEFAULT 0,
    duration_seconds integer NOT NULL DEFAULT 5,
    source_frame_key varchar(500),
    source_clip_key varchar(500),
    script_data jsonb NOT NULL DEFAULT '{}'::jsonb,
    frame_task_id varchar(64),
    frame_storage_key varchar(500),
    frame_attempt integer NOT NULL DEFAULT 0,
    video_task_id varchar(64),
    video_storage_key varchar(500),
    video_mode varchar(40),
    video_attempt integer NOT NULL DEFAULT 0,
    status varchar(32) NOT NULL DEFAULT 'pending',
    error_message text NOT NULL DEFAULT '',
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (job_id, shot_index)
);
COMMENT ON TABLE viral_clone_shots IS '爆款复刻分镜拆解及逐镜生成明细表';
COMMENT ON COLUMN viral_clone_shots.job_id IS '所属爆款复刻任务标识';
COMMENT ON COLUMN viral_clone_shots.shot_index IS '镜头序号，从 1 开始';
COMMENT ON COLUMN viral_clone_shots.start_ms IS '原视频镜头起始时间（毫秒）';
COMMENT ON COLUMN viral_clone_shots.end_ms IS '原视频镜头结束时间（毫秒）';
COMMENT ON COLUMN viral_clone_shots.duration_seconds IS '目标镜头生成时长（秒）';
COMMENT ON COLUMN viral_clone_shots.source_frame_key IS '原视频抽取的镜头首帧存储键';
COMMENT ON COLUMN viral_clone_shots.source_clip_key IS '原视频切片片段存储键，供全能参考轨使用';
COMMENT ON COLUMN viral_clone_shots.script_data IS '镜头脚本：标题、运镜、动作描述、台词、首帧提示词与视频提示词';
COMMENT ON COLUMN viral_clone_shots.frame_task_id IS '当前生效的首帧替换生图任务标识';
COMMENT ON COLUMN viral_clone_shots.frame_storage_key IS '替换后的首帧实景图存储键';
COMMENT ON COLUMN viral_clone_shots.frame_attempt IS '首帧图生成尝试次数';
COMMENT ON COLUMN viral_clone_shots.video_task_id IS '当前生效的视频生成任务标识';
COMMENT ON COLUMN viral_clone_shots.video_storage_key IS '该镜头生成的视频存储键';
COMMENT ON COLUMN viral_clone_shots.video_mode IS '实际采用的视频生成模式（reference-to-video 或 image-to-video）';
COMMENT ON COLUMN viral_clone_shots.video_attempt IS '视频生成尝试次数';
COMMENT ON COLUMN viral_clone_shots.status IS '分镜状态：pending/frameRunning/frameReady/videoRunning/success/failed';
COMMENT ON COLUMN viral_clone_shots.error_message IS '单镜失败信息';
COMMENT ON COLUMN viral_clone_shots.updated_at IS '分镜更新时间';
