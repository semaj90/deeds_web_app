-- Manual migration: Upgrade public.codebase_chunk_eg2_embeddings from single-column
-- PRIMARY KEY (source_id) to composite recipe PRIMARY KEY (source_id, representation_id, model_revision),
-- and add input_sha256 + input_truncated required by scripts/atlas/build-eg2-index-batch-v1.mts.
--
-- Non-destructive: preserves existing 1,000 GGUF rows while allowing isolated TRT-RTX / ONNX Q8 rows.
-- Apply only with explicit operator approval; do not use drizzle-kit push on live data.

BEGIN;

ALTER TABLE public.codebase_chunk_eg2_embeddings
  ADD COLUMN IF NOT EXISTS input_sha256 text,
  ADD COLUMN IF NOT EXISTS input_truncated boolean NOT NULL DEFAULT false;

ALTER TABLE public.codebase_chunk_eg2_embeddings
  DROP CONSTRAINT IF EXISTS codebase_chunk_eg2_embeddings_pkey;

ALTER TABLE public.codebase_chunk_eg2_embeddings
  ADD CONSTRAINT codebase_chunk_eg2_embeddings_pkey
  PRIMARY KEY (source_id, representation_id, model_revision);

COMMIT;
