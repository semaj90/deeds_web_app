-- Down migration for 20261206_eg2_language_and_multicolumn_indexes_v1.sql
DROP INDEX CONCURRENTLY IF EXISTS public.idx_codebase_chunk_pgsearch_bm25;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_codebase_chunk_index_lang_path_hash;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_codebase_chunk_eg2_rep_hash;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_codebase_chunk_eg2_rep_lang_path;
ALTER TABLE public.codebase_chunk_eg2_embeddings DROP COLUMN IF EXISTS language;
