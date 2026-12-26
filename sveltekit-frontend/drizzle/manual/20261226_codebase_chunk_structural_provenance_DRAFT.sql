-- SUPERSEDED — DO NOT APPLY.
-- Follow-up read-only audit found the exact byte span and span digest in the
-- existing metadata.source_span JSONB owner for 124,984 rows. Recipe/tokenizer
-- metadata can use that existing JSONB owner; see
-- scripts/atlas/lib/chunk-provenance-metadata-v1.mjs. This retained historical
-- draft is not a migration proposal and must not be applied.
-- Additive provenance fields on the existing codebase_chunk_index owner.
-- Required because live PG18 lacks exact code-chunk byte spans, a full chunk
-- SHA-256 (content_hash is legacy/heterogeneous), and tokenizer/extraction
-- recipe revisions. Source/workspace/binding/lineage identity remains in the
-- existing owners; this migration does not create a new registry or backfill.
--
-- Before any application: review current schema receipt
-- .tmp/review/wave35-chunk-schema-effects-readonly-v1.json and obtain separate
-- approval. Do not apply during an audit or read-only canary.

BEGIN;

ALTER TABLE public.codebase_chunk_index
  ADD COLUMN IF NOT EXISTS byte_start bigint,
  ADD COLUMN IF NOT EXISTS byte_end bigint,
  ADD COLUMN IF NOT EXISTS chunk_content_sha256 text,
  ADD COLUMN IF NOT EXISTS tokenizer_revision text,
  ADD COLUMN IF NOT EXISTS extraction_recipe_revision text;

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.codebase_chunk_index'::regclass
      AND conname = 'codebase_chunk_index_byte_span_pair_ck'
  ) THEN
    ALTER TABLE public.codebase_chunk_index
      ADD CONSTRAINT codebase_chunk_index_byte_span_pair_ck
      CHECK (
        (byte_start IS NULL AND byte_end IS NULL)
        OR (byte_start IS NOT NULL AND byte_end IS NOT NULL AND byte_start >= 0 AND byte_end > byte_start)
      ) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.codebase_chunk_index'::regclass
      AND conname = 'codebase_chunk_index_chunk_content_sha256_ck'
  ) THEN
    ALTER TABLE public.codebase_chunk_index
      ADD CONSTRAINT codebase_chunk_index_chunk_content_sha256_ck
      CHECK (chunk_content_sha256 IS NULL OR chunk_content_sha256 ~ '^[0-9a-f]{64}$') NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.codebase_chunk_index'::regclass
      AND conname = 'codebase_chunk_index_tokenizer_revision_ck'
  ) THEN
    ALTER TABLE public.codebase_chunk_index
      ADD CONSTRAINT codebase_chunk_index_tokenizer_revision_ck
      CHECK (tokenizer_revision IS NULL OR token_count IS NOT NULL) NOT VALID;
  END IF;
END
$migration$;

COMMIT;
