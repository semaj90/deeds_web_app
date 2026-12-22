-- EG2 cohort census: chunk join, lineage, FP32 coverage, input-hash reproducibility. Read-only.
-- Run: docker exec -i legal-ai-postgres psql -U legal_admin -d legal_ai_db -X -v ON_ERROR_STOP=1 < this-file
-- input_sha256 is recomputed from the CURRENT chunk content, so 'unexplained' means stale text or another recipe.
-- btrim approximates JavaScript trim(); recheck any 'unexplained' rows in JavaScript before calling them stale.
-- Counts are diagnostics, not source authority or recall proof.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '90s';
WITH x AS (
  SELECT e.representation_id, e.model_revision, e.embedding, e.embedding_fp32,
         c.id AS chunk_id, c.source_revision, c.relative_path AS p,
         right(e.input_sha256, 64) AS h,
         btrim(c.content, E' \t\n\r\f\x0B' || chr(65279) || chr(160)) AS t
  FROM public.codebase_chunk_eg2_embeddings e
  LEFT JOIN public.codebase_chunk_index c ON c.id = e.source_id
), y AS (
  SELECT *,
    CASE
      WHEN h IS NULL THEN 'no_input_hash'
      WHEN h = encode(sha256(convert_to('title: ' || p || ' | text: ' || t, 'UTF8')), 'hex') THEN 'title=chunk_path'
      WHEN h = encode(sha256(convert_to('title: sveltekit-frontend/' || p || ' | text: ' || t, 'UTF8')), 'hex') THEN 'title=sveltekit-frontend/path'
      ELSE 'unexplained'
    END AS input_form
  FROM x
)
SELECT representation_id, input_form,
       count(*) AS rows,
       count(embedding) AS with_vector,
       count(embedding_fp32) AS with_fp32,
       count(*) FILTER (WHERE chunk_id IS NULL) AS missing_chunk,
       count(*) FILTER (WHERE chunk_id IS NOT NULL AND source_revision IS NULL) AS missing_source_revision,
       count(DISTINCT model_revision) AS model_revisions
FROM y
GROUP BY representation_id, input_form
ORDER BY representation_id, input_form;
ROLLBACK;
