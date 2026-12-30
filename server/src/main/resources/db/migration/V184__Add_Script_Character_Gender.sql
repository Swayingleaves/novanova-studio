-- 为剧本人物表新增性别/视觉性别特征字段，默认空串无损兼容存量数据
ALTER TABLE script_characters
    ADD COLUMN IF NOT EXISTS gender VARCHAR(40) NOT NULL DEFAULT '';

COMMENT ON COLUMN script_characters.gender IS '人物性别/视觉性别特征：male男/female女/masculine偏男性特征/feminine偏女性特征/androgynous中性/none无性别/空串未指定';
