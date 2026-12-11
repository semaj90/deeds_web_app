-- Registers the existing EG2 CPU challenger lane (1,000 rows in codebase_chunk_eg2_embeddings, written 2026-10-15)
-- in atlas_representations. Unknown provenance is recorded as 'unknown', never guessed: those rows carry no
-- input_sha256, and the prompt template and tokenizer used then were not recorded.
-- Default ends in ROLLBACK (rehearsal). To apply: psql -v ON_ERROR_STOP=1 -v apply=1 (operator-approved only).
\if :{?apply}
\else
\set apply 0
\endif
BEGIN;
INSERT INTO atlas_representations (
  representation_id, schema_version, upstream_model_id, upstream_revision, tokenizer_revision, artifact_digest,
  native_dimensions, output_dimensions, dimension_method, normalization, pooling, quantization, input_role,
  prompt_template_id, prompt_template_revision, max_input_tokens, truncation_policy, lifecycle_status,
  verification_status, created_at, verified_at, supersedes_representation_id, notes)
VALUES (
  'embeddinggemma2-q8-challenger', 'atlas_representation_registry_v3', 'google/embeddinggemma-2',
  'unsloth/embeddinggemma-2-GGUF:embeddinggemma-2-Q8_0.gguf@sha256:6f1bd4ac6c5df7444f9cca7ca36cafe6cfa34cd6f49fefb1e0b4be8143aed8bc',
  'unknown', 'sha256:6f1bd4ac6c5df7444f9cca7ca36cafe6cfa34cd6f49fefb1e0b4be8143aed8bc',
  768, 768, 'NATIVE', 'L2', 'MEAN', 'q8_0', 'DOCUMENT', 'unknown', 'unknown', 0, 'END', 'CANDIDATE',
  'UNVERIFIED', now(), NULL, NULL,
  'EG2 CPU Q8_0 challenger (:8094). 1,000 vectors written 2026-10-15 with no input_sha256; prompt template and tokenizer revision not recorded. Not projected to Qdrant. Registered 2026-12-10 for lineage only; not comparable to semantic_768_eg2_trt_rtx_v1 without a parity receipt.')
ON CONFLICT (representation_id) DO NOTHING;
SELECT representation_id, quantization, prompt_template_id, verification_status FROM atlas_representations WHERE representation_id = 'embeddinggemma2-q8-challenger';
SELECT count(*) AS rows_in_tx FROM atlas_representations;
\if :apply
COMMIT;
\else
ROLLBACK;
\endif
SELECT count(*) AS rows_after FROM atlas_representations;
