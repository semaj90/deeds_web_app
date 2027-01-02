-- Additive binary-quantized HNSW challenger index on canonical EG2 FP32 rows.
-- Authorized by operator DDL grant in session 2027-01-01.
-- Zero row mutations, zero drops, zero renames. Uses actual live column `embedding_fp32`
-- (NOT draft `semantic_768_eg2`, which does not exist in live PG18).
--
-- Rollback (if ever rejected after Recall@10 benchmark):
--   DROP INDEX CONCURRENTLY IF EXISTS public.idx_codebase_chunk_eg2_binary_hnsw_v1;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_codebase_chunk_eg2_binary_hnsw_v1
ON public.codebase_chunk_eg2_embeddings
USING hnsw (
    (binary_quantize(embedding_fp32)::bit(768)) bit_hamming_ops
)
WITH (m = 16, ef_construction = 100)
WHERE embedding_fp32 IS NOT NULL;
