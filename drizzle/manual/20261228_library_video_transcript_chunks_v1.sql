-- APPLIED to legal_ai_db on 2026-12-28 after approval (one transaction).
--
-- Text of the coding/study video library transcripts, with keyword search. This is library
-- material, not case evidence: it has no evidence or case link on purpose. Vectors go in the
-- existing public.video_transcript_eg2_embeddings_v1 (evidence_id NULL), joined on segment_key.
--
-- Loader: scripts/atlas/video_transcript_pg_load_v1.py (rehearses by default).
-- Pre-image (legal_ai_db, 2026-12-28): public.library_video_transcript_chunks_v1 does not exist.
-- Additive only: one new table and three indexes; no existing object is altered.
--
-- Apply only after approval, in one transaction:
--   psql -v ON_ERROR_STOP=1 --single-transaction -f <this file>
-- Then: add the table to drizzle.config.ts tablesFilter and drizzle/sidecar-migrations.json.
--
-- Post-check:
--   \d public.library_video_transcript_chunks_v1
--   SELECT count(*) FROM public.library_video_transcript_chunks_v1;  -- 0 before the first load

CREATE TABLE IF NOT EXISTS public.library_video_transcript_chunks_v1 (
    segment_key           TEXT NOT NULL CHECK (segment_key ~ '^video:[0-9a-f]{12}:[0-9]+-[0-9]+$'),
    asr_model_revision    TEXT NOT NULL,
    source_sha256         TEXT NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
    start_ms              INTEGER NOT NULL CHECK (start_ms >= 0),
    end_ms                INTEGER NOT NULL,
    library               TEXT NOT NULL,
    relative_path         TEXT NOT NULL,
    title                 TEXT NOT NULL,
    transcript_text       TEXT NOT NULL,
    text_sha256           TEXT NOT NULL,
    asr_model             TEXT NOT NULL,
    language              TEXT,
    suggested_languages   TEXT[] NOT NULL DEFAULT '{}',
    suggested_domains     TEXT[] NOT NULL DEFAULT '{}',
    rules_revision        TEXT NOT NULL,
    packet_file_sha256    TEXT NOT NULL CHECK (packet_file_sha256 ~ '^[0-9a-f]{64}$'),
    classification_status TEXT NOT NULL DEFAULT 'PROPOSAL_ONLY' CHECK (classification_status = 'PROPOSAL_ONLY'),
    canonical_authority   BOOLEAN NOT NULL DEFAULT FALSE CHECK (canonical_authority = FALSE),
    loaded_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    search_tsv            TSVECTOR GENERATED ALWAYS AS (
        setweight(to_tsvector('english'::regconfig, title), 'A')
        || setweight(to_tsvector('english'::regconfig, transcript_text), 'B')
    ) STORED,
    PRIMARY KEY (segment_key, asr_model_revision),
    CONSTRAINT lvtc_time_range_ok CHECK (end_ms >= start_ms),
    -- The database itself refuses text that does not match its checksum.
    CONSTRAINT lvtc_text_checksum_ok CHECK (text_sha256 = encode(sha256(convert_to(transcript_text, 'UTF8')), 'hex'))
);

CREATE INDEX IF NOT EXISTS idx_lvtc_search_tsv
    ON public.library_video_transcript_chunks_v1 USING GIN (search_tsv);
CREATE INDEX IF NOT EXISTS idx_lvtc_source
    ON public.library_video_transcript_chunks_v1 (source_sha256, start_ms);
CREATE INDEX IF NOT EXISTS idx_lvtc_library
    ON public.library_video_transcript_chunks_v1 (library);
