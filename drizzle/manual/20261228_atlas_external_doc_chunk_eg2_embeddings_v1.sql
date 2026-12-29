-- NOT APPLIED. Rehearse with: py -3.13 scripts/atlas/external_doc_eg2_vectors_v1.py --rehearse
--
-- atlas_external_doc_chunks.content_embedding holds vectors from more than one model and records none.
-- This sidecar holds one EG2 space only, with the model and input recorded. The old column is left as it is.
-- Additive only: one new table and two indexes.
--
-- Pre-image (legal_ai_db, 2026-12-28): public.atlas_external_doc_chunk_eg2_embeddings_v1 does not exist.
-- A chunk longer than the model context is split; each part has its own row and character span.
-- Post-check: row count equals the loader receipt; one representation_id; one model_revision.

CREATE TABLE public.atlas_external_doc_chunk_eg2_embeddings_v1 (
    chunk_row_id uuid NOT NULL REFERENCES public.atlas_external_doc_chunks (id) ON DELETE CASCADE,
    representation_id text NOT NULL CHECK (btrim(representation_id) <> ''),
    model_revision text NOT NULL CHECK (btrim(model_revision) <> ''),
    input_sha256 text NOT NULL CHECK (input_sha256 ~ '^sha256:[0-9a-f]{64}$'),
    part_ordinal integer NOT NULL CHECK (part_ordinal >= 0),
    part_start_char integer NOT NULL CHECK (part_start_char >= 0),
    part_end_char integer NOT NULL CHECK (part_end_char > part_start_char),
    embedding halfvec(768) NOT NULL,
    canonical_authority boolean NOT NULL DEFAULT false CHECK (canonical_authority = false),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (chunk_row_id, representation_id, model_revision, part_ordinal)
);

CREATE INDEX idx_aedc_eg2_v1_hnsw
    ON public.atlas_external_doc_chunk_eg2_embeddings_v1 USING hnsw (embedding halfvec_cosine_ops);
