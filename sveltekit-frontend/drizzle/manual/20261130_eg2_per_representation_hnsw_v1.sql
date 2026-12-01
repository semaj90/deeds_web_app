-- Per-representation partial HNSW indexes for codebase_chunk_eg2_embeddings.
--
-- Pre-image (read 2026-11-30): 16,304 rows; semantic_768_eg2_trt_rtx_v1 = 15,304,
-- embeddinggemma2-q8-challenger = 1,000. Indexes: pkey, domain btree, and one combined
-- codebase_chunk_eg2_embeddings_hnsw (32 MB) that mixes both representations.
-- Why: the two representations are not interchangeable (712 shared sources average
-- cosine 0.90), so each needs its own graph. A query uses a partial index only when it
-- filters on the same representation_id literal.
-- Additive only. The combined index is kept. No rows change.
--
-- Run with psql in autocommit mode (CONCURRENTLY cannot run inside a transaction).
-- Post-check: both indexes exist with indisvalid = true; row count unchanged.
-- Down: DROP INDEX CONCURRENTLY IF EXISTS <name>;

CREATE INDEX CONCURRENTLY IF NOT EXISTS codebase_chunk_eg2_trt_rtx_v1_hnsw
  ON public.codebase_chunk_eg2_embeddings USING hnsw (embedding halfvec_cosine_ops)
  WITH (m = 16, ef_construction = 200)
  WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1';

CREATE INDEX CONCURRENTLY IF NOT EXISTS codebase_chunk_eg2_q8_challenger_hnsw
  ON public.codebase_chunk_eg2_embeddings USING hnsw (embedding halfvec_cosine_ops)
  WITH (m = 16, ef_construction = 200)
  WHERE representation_id = 'embeddinggemma2-q8-challenger';
