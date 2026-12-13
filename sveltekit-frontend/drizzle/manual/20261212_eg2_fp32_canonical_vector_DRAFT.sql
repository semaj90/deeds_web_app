-- DRAFT / ACTIVE CANDIDATE. NOT APPLIED.
-- Purpose: retain the original FP32 EG2 output as canonical 768D data. The
-- halfvec HNSW challenger is an expression over that FP32 column, so it measures
-- the lossy index representation against the same canonical vectors.
-- The existing halfvec column/indexes remain legacy compatibility data until
-- their callers and NOT NULL constraint can be retired in a separately reviewed change.
-- Do not cast/backfill existing halfvec rows: the original FP32 values cannot be
-- recovered from half precision. Existing rows remain halfvec-only until an
-- authorized source-qualified re-embedding/reconciliation path fills this column.
-- Apply only after reviewed migration approval and writer rollout coordination.

-- `ADD COLUMN IF NOT EXISTS` alone can silently accept a pre-existing column
-- with the wrong type. Refuse that state before attempting any DDL.
DO $eg2_fp32_preflight$
DECLARE
  existing_type text;
BEGIN
  IF to_regclass('public.codebase_chunk_eg2_embeddings') IS NULL THEN
    RAISE EXCEPTION 'EG2_FP32_TABLE_MISSING';
  END IF;

  SELECT format_type(a.atttypid, a.atttypmod)
    INTO existing_type
  FROM pg_attribute a
  WHERE a.attrelid = 'public.codebase_chunk_eg2_embeddings'::regclass
    AND a.attname = 'embedding_fp32'
    AND a.attnum > 0
    AND NOT a.attisdropped;

  IF existing_type IS NOT NULL AND existing_type <> 'vector(768)' THEN
    RAISE EXCEPTION 'EG2_FP32_EXISTING_COLUMN_TYPE_MISMATCH: %', existing_type;
  END IF;
END
$eg2_fp32_preflight$;

ALTER TABLE public.codebase_chunk_eg2_embeddings
  ADD COLUMN IF NOT EXISTS embedding_fp32 vector(768);

COMMENT ON COLUMN public.codebase_chunk_eg2_embeddings.embedding_fp32 IS
  'Canonical FP32 EG2 768D model output. Populate only from the pinned worker output under the existing source/write authority. Never derive by casting the halfvec challenger.';

-- Run outside a transaction after the nullable column is present.
CREATE INDEX CONCURRENTLY IF NOT EXISTS codebase_chunk_eg2_trt_rtx_v1_fp32_halfvec_hnsw_challenger
  ON public.codebase_chunk_eg2_embeddings USING hnsw ((embedding_fp32::halfvec(768)) halfvec_cosine_ops)
  WITH (m = 16, ef_construction = 200)
  WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1'
    AND embedding_fp32 IS NOT NULL;

COMMENT ON INDEX public.codebase_chunk_eg2_trt_rtx_v1_fp32_halfvec_hnsw_challenger IS
  'Measured memory-saving ANN challenger over canonical FP32 EG2 vectors; exact-rescore returned candidates from embedding_fp32. Do not promote without frozen-query recall, latency, and index-size comparison.';

-- `CREATE INDEX IF NOT EXISTS` also trusts an existing same-name index. Verify
-- that it is valid, ready, on this table, and has the intended vector operator
-- class and FP32 expression before accepting the migration as complete.
DO $eg2_fp32_index_readback$
DECLARE
  index_valid boolean;
  index_definition text;
BEGIN
  SELECT i.indisvalid AND i.indisready, pg_get_indexdef(c.oid)
    INTO index_valid, index_definition
  FROM pg_index i
  JOIN pg_class c ON c.oid = i.indexrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'codebase_chunk_eg2_trt_rtx_v1_fp32_halfvec_hnsw_challenger'
    AND i.indrelid = 'public.codebase_chunk_eg2_embeddings'::regclass;

  IF NOT FOUND
     OR index_valid IS NOT TRUE
     OR index_definition NOT ILIKE '%embedding_fp32%'
     OR index_definition NOT ILIKE '%halfvec_cosine_ops%'
     OR index_definition NOT ILIKE '%semantic_768_eg2_trt_rtx_v1%' THEN
    RAISE EXCEPTION 'EG2_FP32_HALFVEC_INDEX_READBACK_MISMATCH';
  END IF;
END
$eg2_fp32_index_readback$;

-- Read-only post-checks; existing rows are expected to remain NULL in embedding_fp32.
SELECT count(*) AS eg2_rows,
       count(*) FILTER (WHERE embedding_fp32 IS NOT NULL) AS fp32_rows,
       count(*) FILTER (WHERE embedding IS NOT NULL) AS halfvec_rows
FROM public.codebase_chunk_eg2_embeddings
WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1';

SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'codebase_chunk_eg2_embeddings'
  AND indexname = 'codebase_chunk_eg2_trt_rtx_v1_fp32_halfvec_hnsw_challenger';
