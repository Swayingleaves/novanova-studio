-- 为漫剧正式镜头新增是否生成画面字幕开关
ALTER TABLE comic_drama_shots
    ADD COLUMN IF NOT EXISTS include_subtitles BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN comic_drama_shots.include_subtitles IS '是否生成画面字幕：勾选后合成最终视频提示词时要求画面呈现字幕';
