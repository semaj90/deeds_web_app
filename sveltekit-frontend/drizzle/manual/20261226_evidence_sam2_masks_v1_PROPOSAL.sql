-- SAM 2 mask lineage registry (PROPOSAL, not applied).
-- One row per stored mask object and evidence source revision, so a mask object can be traced to its
-- evidence and orphaned objects can be found. A mask is a derived 2D silhouette, never evidence itself.
--
-- Pre-image (checked read-only 2026-12-26): to_regclass('evidence_sam2_masks') IS NULL; evidence.id is uuid.
-- Rehearsed 2026-12-26 in a rolled-back transaction: applied twice, 12 columns, 7 checks, 3 indexes; a duplicate
-- run, a wrong object key and a NaN score were rejected; the table was absent afterwards. Hold until a writer exists.
-- Additive: no existing table is changed and no row is written.
-- Deleting evidence keeps the row with evidence_id NULL, so its mask object can still be found and removed.

CREATE TABLE IF NOT EXISTS evidence_sam2_masks (
  mask_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  evidence_id uuid REFERENCES evidence(id) ON DELETE SET NULL,
  source_revision text NOT NULL,
  mask_object_key text NOT NULL,
  mask_sha256 text NOT NULL,
  target_box_index integer NOT NULL,
  source_detection_index integer,
  label text NOT NULL,
  iou_score double precision NOT NULL,
  runner_version text NOT NULL,
  checkpoint_sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT evidence_sam2_masks_source_revision_check CHECK (source_revision ~ '^sha256:[a-f0-9]{64}$'),
  CONSTRAINT evidence_sam2_masks_mask_sha256_check CHECK (mask_sha256 ~ '^[a-f0-9]{64}$'),
  CONSTRAINT evidence_sam2_masks_object_key_check CHECK (mask_object_key = 'derived/sam2/' || mask_sha256 || '.png'),
  CONSTRAINT evidence_sam2_masks_checkpoint_check CHECK (checkpoint_sha256 ~ '^[a-f0-9]{64}$'),
  CONSTRAINT evidence_sam2_masks_box_index_check CHECK (target_box_index >= 0 AND (source_detection_index IS NULL OR source_detection_index >= 0)),
  CONSTRAINT evidence_sam2_masks_iou_check CHECK (iou_score >= 0 AND iou_score <= 1),
  CONSTRAINT evidence_sam2_masks_label_check CHECK (length(label) BETWEEN 1 AND 256)
);

-- Re-running the same model on the same source must not add a second row for the same box.
CREATE UNIQUE INDEX IF NOT EXISTS evidence_sam2_masks_run_box_uidx
  ON evidence_sam2_masks (evidence_id, source_revision, checkpoint_sha256, runner_version, target_box_index);
CREATE INDEX IF NOT EXISTS evidence_sam2_masks_object_key_idx ON evidence_sam2_masks (mask_object_key);

-- Post-checks:
--   SELECT count(*) FROM information_schema.columns WHERE table_name = 'evidence_sam2_masks';          -- 12
--   SELECT count(*) FROM evidence_sam2_masks;                                                          -- 0
--   SELECT count(*) FROM pg_constraint WHERE conrelid = 'evidence_sam2_masks'::regclass AND contype = 'c'; -- 7
--   SELECT count(*) FROM pg_indexes WHERE tablename = 'evidence_sam2_masks';                           -- 3
