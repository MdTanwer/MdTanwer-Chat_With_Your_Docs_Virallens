ALTER TABLE document_versions
  ADD COLUMN IF NOT EXISTS processing_progress SMALLINT NOT NULL DEFAULT 0
    CHECK (processing_progress >= 0 AND processing_progress <= 100),
  ADD COLUMN IF NOT EXISTS processing_stage TEXT;

UPDATE document_versions
SET processing_progress = 100
WHERE status IN ('ready', 'superseded') AND processing_progress = 0;
