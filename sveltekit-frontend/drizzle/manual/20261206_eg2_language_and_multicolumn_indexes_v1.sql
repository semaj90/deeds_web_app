-- Additive migration: add language column + multi-column indexes on
-- codebase_chunk_eg2_embeddings, plus multi-column language/path/hash and
-- ParadeDB bm25 index on codebase_chunk_index.
-- Run in autocommit mode (CREATE INDEX CONCURRENTLY cannot run inside a transaction).
-- Down: see 20261206_eg2_language_and_multicolumn_indexes_v1_down.sql

ALTER TABLE public.codebase_chunk_eg2_embeddings
  ADD COLUMN IF NOT EXISTS language text;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_codebase_chunk_eg2_rep_lang_path
  ON public.codebase_chunk_eg2_embeddings (representation_id, language, relative_path);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_codebase_chunk_eg2_rep_hash
  ON public.codebase_chunk_eg2_embeddings (representation_id, content_hash);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_codebase_chunk_index_lang_path_hash
  ON public.codebase_chunk_index (language, relative_path, file_content_hash);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_codebase_chunk_pgsearch_bm25
  ON public.codebase_chunk_index
  USING bm25 (id, content, relative_path, symbol)
  WITH (key_field = 'id');
