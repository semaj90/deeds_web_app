-- APPLIED 2026-12-28 (legal_ai_db @ 127.0.0.1:5434) after rollback rehearsal; 9 indexes verified.
-- Additive FTS + JSONB GIN + canonical EG2 FP32 sidecar for video/audio transcripts (0 rows in sidecar).
-- Matches live columns inspected via information_schema on PG 18.7 (legal_ai_db @ 127.0.0.1:5434):
--   - public.audio_transcripts (4 rows live): full_text, metadata jsonb, case_id, evidence_id
--   - public.evidence_transcript_segments (0 rows live): text, translated_text, metadata_json jsonb, start_ms, end_ms
--
-- Representation safety:
--   - PG 18.7 owns canonical FP32 `vector(768)` rows inside the separate sidecar table.
--   - Qdrant `video_transcripts_eg2_768_turbo8` (`datatype: "turbo8"`, gRPC :6334) is a rebuildable
--     projection only. Never mix `:8094` CPU Q8 and `:18094` FP32 TRT-RTX in one representation_id.

/*
BEGIN;

-- 1. Full-text + JSONB KV indexes on public.audio_transcripts
ALTER TABLE public.audio_transcripts
    ADD COLUMN IF NOT EXISTS search_tsv TSVECTOR GENERATED ALWAYS AS (
        to_tsvector('english', coalesce(full_text, ''))
    ) STORED;

CREATE INDEX IF NOT EXISTS idx_audio_transcripts_search_tsv
    ON public.audio_transcripts USING GIN (search_tsv);
CREATE INDEX IF NOT EXISTS idx_audio_transcripts_metadata_gin
    ON public.audio_transcripts USING GIN (metadata jsonb_path_ops);
CREATE INDEX IF NOT EXISTS idx_audio_transcripts_case_evidence
    ON public.audio_transcripts (case_id, evidence_id)
    WHERE case_id IS NOT NULL;

-- 2. Full-text + JSONB KV indexes on public.evidence_transcript_segments
ALTER TABLE public.evidence_transcript_segments
    ADD COLUMN IF NOT EXISTS search_tsv TSVECTOR GENERATED ALWAYS AS (
        to_tsvector('english', coalesce(text, '') || ' ' || coalesce(translated_text, ''))
    ) STORED;

CREATE INDEX IF NOT EXISTS idx_ets_search_tsv
    ON public.evidence_transcript_segments USING GIN (search_tsv);
CREATE INDEX IF NOT EXISTS idx_ets_metadata_gin
    ON public.evidence_transcript_segments USING GIN (metadata_json jsonb_path_ops);

-- 3. Separate canonical FP32 EG2 768-d sidecar (keeps raw transcript rows immutable)
CREATE TABLE IF NOT EXISTS public.video_transcript_eg2_embeddings_v1 (
    segment_key              TEXT NOT NULL,
    representation_id        TEXT NOT NULL,
    representation_revision  TEXT NOT NULL,
    model_artifact_sha256    TEXT NOT NULL CHECK (model_artifact_sha256 ~ '^[0-9a-f]{64}$'),
    source_sha256            TEXT NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
    evidence_id              UUID REFERENCES public.evidence(id) ON DELETE SET NULL,
    transcript_segment_id    UUID REFERENCES public.evidence_transcript_segments(id) ON DELETE SET NULL,
    start_ms                 INT NOT NULL CHECK (start_ms >= 0),
    end_ms                   INT NOT NULL,
    embedding_768            vector(768) NOT NULL,
    qdrant_collection        TEXT NOT NULL DEFAULT 'video_transcripts_eg2_768_turbo8',
    qdrant_point_id          TEXT,
    projection_revision      TEXT,
    payload_schema_version   TEXT NOT NULL DEFAULT 'eg2-turbo8-v1'
                             CHECK (payload_schema_version = 'eg2-turbo8-v1'),
    metadata_kv              JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (segment_key, representation_id, representation_revision),
    CONSTRAINT vt_eg2_time_range_ok CHECK (end_ms >= start_ms)
);

CREATE INDEX IF NOT EXISTS idx_vt_eg2_rep_source
    ON public.video_transcript_eg2_embeddings_v1 (representation_id, source_sha256, start_ms);
CREATE INDEX IF NOT EXISTS idx_vt_eg2_qdrant_point
    ON public.video_transcript_eg2_embeddings_v1 (qdrant_collection, qdrant_point_id)
    WHERE qdrant_point_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_vt_eg2_metadata_gin
    ON public.video_transcript_eg2_embeddings_v1 USING GIN (metadata_kv jsonb_path_ops);
CREATE INDEX IF NOT EXISTS idx_vt_eg2_hnsw
    ON public.video_transcript_eg2_embeddings_v1 USING hnsw (embedding_768 vector_cosine_ops)
    WITH (m = 16, ef_construction = 64);

COMMIT;
*/
