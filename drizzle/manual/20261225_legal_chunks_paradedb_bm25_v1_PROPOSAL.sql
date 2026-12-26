-- APPLIED 2026-12-25 to legal_ai_db @ 127.0.0.1:5434 (operator approved in chat).
-- Receipt: .tmp/review/legal-chunks-fts-bm25-audit-v1.json (sha256:fd3f4aebbea5f237c0d48ed7cf4e7149e3faccb89e7324065422e753d11aa588)
-- Results:
--   idx_legal_chunks_pgsearch_bm25: 27 MB, 1839.7 ms build; 6.488 ms BM25 vs 181.319 ms FTS (27.9x faster, identical Top-3 UUIDs).
--   idx_legal_nodes_pgsearch_bm25:  6,632 kB, 359.4 ms build.
--
-- Matches live PG18 pg_search 0.25.1 pattern from idx_codebase_chunk_pgsearch_bm25:
--   CREATE INDEX idx_codebase_chunk_pgsearch_bm25
--     ON public.codebase_chunk_index USING bm25 (id, content, relative_path, symbol)
--     WITH (key_field=id);

CREATE INDEX IF NOT EXISTS idx_legal_chunks_pgsearch_bm25
  ON public.legal_chunks USING bm25 (id, chunk_text, summary)
  WITH (key_field=id);

CREATE INDEX IF NOT EXISTS idx_legal_nodes_pgsearch_bm25
  ON public.legal_nodes USING bm25 (id, heading, citation_label)
  WITH (key_field=id);
