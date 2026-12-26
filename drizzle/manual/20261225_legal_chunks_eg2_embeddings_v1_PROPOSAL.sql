-- APPLIED 2026-12-25 (legal_ai_db @ 127.0.0.1:5434) after rollback rehearsal.
-- Empty additive sidecar tables created with 0 rows; existing EG1 vectors untouched.
-- Mirrors public.codebase_chunk_eg2_embeddings to establish an isolated
-- EmbeddingGemma 2 (EG2, 768-d halfvec) sidecar for legal_chunks (60,432 rows)
-- and legal_glossary (864 rows) without overwriting legacy EG1 vectors.
--
-- Why separate sidecar tables are mandatory:
--   Per STATUTE_EMBEDDING_RECIPE_V1 (REC-15, measured 2026-10-29), existing
--   public.legal_chunks.embedding (60,431 / 60,432 non-null) is EG1
--   (`embeddinggemma:latest`, cosine 1.0000 on 20/20 sampled chunks).
--   EG2 (`embeddinggemma2:q8_0` / `google/embeddinggemma-2`) has mean cosine
--   -0.03 against those stored vectors — a distinct vector space.
--   Do NOT switch /api/statutes/search, /api/precedents/search, or
--   /api/glossary/search to EG2 query vectors until these sidecars are
--   backfilled, parity-verified, and cut over atomically.
--
-- Apply order (requires explicit operator approval + GPU lease for :18094):
--   1. Free disk space on C: before bulk backfill.
--   2. Review & apply this DDL in a transaction.
--   3. Backfill legal_chunks_eg2_embeddings (60,432 rows) and
--      legal_glossary_eg2_embeddings (864 rows) via :18094 TRT-RTX.
--   4. Verify recall/parity against the legal golden query set and mirror
--      admitted canonical rows to Qdrant `legal_canon_chunks` (currently 0 pts).
--   5. Atomically switch the three /api/*/search routes and UI status badge.

/*
BEGIN;

CREATE TABLE IF NOT EXISTS public.legal_chunks_eg2_embeddings (
    chunk_id uuid NOT NULL REFERENCES public.legal_chunks(id) ON DELETE CASCADE,
    representation_id text NOT NULL,
    model_revision text NOT NULL,
    content_hash text,
    input_sha256 text,
    input_truncated boolean NOT NULL DEFAULT false,
    embedding halfvec(768) NOT NULL,
    embedding_fp32 vector(768),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT legal_chunks_eg2_embeddings_pkey
        PRIMARY KEY (chunk_id, representation_id, model_revision)
);

CREATE INDEX IF NOT EXISTS legal_chunks_eg2_embeddings_rep_hash_idx
    ON public.legal_chunks_eg2_embeddings USING btree (representation_id, content_hash);

CREATE INDEX IF NOT EXISTS legal_chunks_eg2_trt_rtx_v1_hnsw
    ON public.legal_chunks_eg2_embeddings
    USING hnsw (embedding halfvec_cosine_ops) WITH (m = 16, ef_construction = 200)
    WHERE (representation_id = 'semantic_768_eg2_trt_rtx_v1');

CREATE TABLE IF NOT EXISTS public.legal_glossary_eg2_embeddings (
    glossary_id uuid NOT NULL REFERENCES public.legal_glossary(id) ON DELETE CASCADE,
    representation_id text NOT NULL,
    model_revision text NOT NULL,
    content_hash text,
    input_sha256 text,
    input_truncated boolean NOT NULL DEFAULT false,
    embedding halfvec(768) NOT NULL,
    embedding_fp32 vector(768),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT legal_glossary_eg2_embeddings_pkey
        PRIMARY KEY (glossary_id, representation_id, model_revision)
);

CREATE INDEX IF NOT EXISTS legal_glossary_eg2_trt_rtx_v1_hnsw
    ON public.legal_glossary_eg2_embeddings
    USING hnsw (embedding halfvec_cosine_ops) WITH (m = 16, ef_construction = 200)
    WHERE (representation_id = 'semantic_768_eg2_trt_rtx_v1');

COMMIT;
*/
