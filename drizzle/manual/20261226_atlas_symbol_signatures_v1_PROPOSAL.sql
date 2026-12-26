-- APPLIED 2026-12-26 (legal_ai_db @ 127.0.0.1:5434) after rollback rehearsal.
-- Empty additive sidecar table created with 0 rows; atlas_symbol_versions untouched.
-- Additive sidecar table for ACEPKT-16 verified AST signature extraction.
--
-- Why a separate table instead of mutating public.atlas_symbol_versions:
--   - Existing parameter_names/parameter_types/return_types columns hold non-null
--     empty arrays `[]` across all 32,897 rows (unable to distinguish
--     EXTRACTED_ZERO_PARAM from NOT_EXTRACTED or SPAN_MISMATCH).
--   - Existing signature_normalized holds raw source snippets on 32,812 rows.
--   - Read-only TS 5.9.3 AST dry run (.tmp/review/acepkt16-ts-signatures-full-dryrun-v1.json)
--     extracted 23,365 / 25,773 (90.66%) cleanly:
--       EXTRACTED_EXPLICIT:    17,214
--       EXTRACTED_ZERO_PARAM:   6,151
--       PARTIAL_SIGNATURE:         95
--       SOURCE_UNRESOLVED:         74
--       SPAN_MISMATCH:          2,239 (fail-closed SHA-256 rejection)

/*
BEGIN;

CREATE TABLE IF NOT EXISTS public.atlas_symbol_signature_extractions_v1 (
    symbol_version_id   text NOT NULL REFERENCES public.atlas_symbol_versions(symbol_version_id) ON DELETE CASCADE,
    parser_id           text NOT NULL,
    parser_revision     text NOT NULL,
    source_revision     text NOT NULL,
    declaration_sha256  text NOT NULL,
    extraction_status   text NOT NULL CHECK (extraction_status IN (
        'EXTRACTED_EXPLICIT',
        'EXTRACTED_ZERO_PARAM',
        'PARTIAL_SIGNATURE',
        'NOT_APPLICABLE',
        'SOURCE_UNRESOLVED',
        'SPAN_MISMATCH'
    )),
    is_async            boolean NOT NULL DEFAULT false,
    parameters          jsonb NOT NULL DEFAULT '[]'::jsonb,
    return_type         text,
    extracted_at        timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT atlas_symbol_signature_extractions_v1_pkey
        PRIMARY KEY (symbol_version_id, parser_id, parser_revision)
);

CREATE INDEX IF NOT EXISTS atlas_symbol_sig_ext_v1_status_idx
    ON public.atlas_symbol_signature_extractions_v1 USING btree (extraction_status);

CREATE INDEX IF NOT EXISTS atlas_symbol_sig_ext_v1_decl_sha_idx
    ON public.atlas_symbol_signature_extractions_v1 USING btree (declaration_sha256);

COMMIT;
*/
