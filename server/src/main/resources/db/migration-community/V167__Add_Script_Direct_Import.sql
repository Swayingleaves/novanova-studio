ALTER TABLE script_source_documents
    ADD COLUMN import_mode VARCHAR(16) NOT NULL DEFAULT 'adapt',
    ADD COLUMN direct_import_status VARCHAR(16) NOT NULL DEFAULT 'none',
    ADD COLUMN direct_import_revision BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN direct_import_confirmed_at TIMESTAMPTZ,
    ADD CONSTRAINT ck_script_source_import_mode CHECK (import_mode IN ('adapt', 'direct')),
    ADD CONSTRAINT ck_script_source_direct_import_status CHECK (direct_import_status IN ('none', 'ready', 'confirmed'));

COMMENT ON COLUMN script_source_documents.import_mode IS '导入模式：adapt 原文校对/改编、direct 剧本免改编直导';
COMMENT ON COLUMN script_source_documents.direct_import_status IS '免改编直导状态：none 未启用、ready 待核对、confirmed 已写入正式剧本';
COMMENT ON COLUMN script_source_documents.direct_import_revision IS '直导预览修订号，用于预览校对与AI识别的乐观锁';
COMMENT ON COLUMN script_source_documents.direct_import_confirmed_at IS '直导结果最近一次确认写入正式剧本的时间';

CREATE TABLE script_direct_import_drafts (
    document_id VARCHAR(64) PRIMARY KEY REFERENCES script_source_documents(id) ON DELETE CASCADE,
    project_id VARCHAR(64) NOT NULL UNIQUE REFERENCES script_projects(id) ON DELETE CASCADE,
    payload_json JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

COMMENT ON TABLE script_direct_import_drafts IS '剧本免改编直导的结构化预览草稿，确认后再事务写入正式剧本表';
COMMENT ON COLUMN script_direct_import_drafts.document_id IS '关联的原文文档标识';
COMMENT ON COLUMN script_direct_import_drafts.project_id IS '关联的剧本项目标识';
COMMENT ON COLUMN script_direct_import_drafts.payload_json IS '直导预览结构化JSON（头部信息、人物、地点、分集、场次、正文块、覆盖率统计）';
COMMENT ON COLUMN script_direct_import_drafts.updated_at IS '预览草稿最近更新时间';
