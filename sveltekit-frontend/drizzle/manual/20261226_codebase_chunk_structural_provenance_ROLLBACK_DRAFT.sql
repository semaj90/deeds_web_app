-- SUPERSEDED — DO NOT APPLY.
-- Destructive rollback for 20261226_codebase_chunk_structural_provenance_DRAFT.sql.
-- First prove all five columns are NULL and the migration has no downstream
-- consumers. Do not run this after values have been admitted without a separate
-- data-preservation and rollback approval.
-- Retained only as historical scratch; the paired forward draft is superseded.

BEGIN;
ALTER TABLE public.codebase_chunk_index
  DROP CONSTRAINT IF EXISTS codebase_chunk_index_tokenizer_revision_ck,
  DROP CONSTRAINT IF EXISTS codebase_chunk_index_chunk_content_sha256_ck,
  DROP CONSTRAINT IF EXISTS codebase_chunk_index_byte_span_pair_ck,
  DROP COLUMN IF EXISTS extraction_recipe_revision,
  DROP COLUMN IF EXISTS tokenizer_revision,
  DROP COLUMN IF EXISTS chunk_content_sha256,
  DROP COLUMN IF EXISTS byte_end,
  DROP COLUMN IF EXISTS byte_start;
COMMIT;
