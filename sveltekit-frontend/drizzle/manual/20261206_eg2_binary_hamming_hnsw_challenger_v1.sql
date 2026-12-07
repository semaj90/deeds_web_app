-- DRAFT / NOT APPLIED TO LIVE DB (2026-12-06)
-- Optional challenger expression index for EG2 RTX binary Hamming prefiltering
-- (binary_quantize(embedding)::bit(768) <~> -> halfvec(768) <=> exact rerank).
--
-- Convention:
--   - Apply only after recall/latency gate sign-off via:
--       psql -v ON_ERROR_STOP=1 -f sveltekit-frontend/drizzle/manual/20261206_eg2_binary_hamming_hnsw_challenger_v1.sql
--   - Never run via `drizzle-kit push` or inside a transaction (`CREATE INDEX CONCURRENTLY`).
--   - Verified live on PG 18.4 + pgvector 0.8.3 (`hnsw` + `bit_hamming_ops` supported; `can_multi_col = f`).

CREATE INDEX CONCURRENTLY IF NOT EXISTS codebase_chunk_eg2_trt_rtx_v1_binary_hamming_hnsw
  ON public.codebase_chunk_eg2_embeddings
  USING hnsw ((binary_quantize(embedding)::bit(768)) bit_hamming_ops)
  WITH (m = 16, ef_construction = 200)
  WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1';
