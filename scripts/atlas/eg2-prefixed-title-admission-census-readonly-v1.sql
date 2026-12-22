-- Read-only: can the existing EG2 write guard admit the prefixed-title rows?
BEGIN READ ONLY;
SELECT count(*) AS grants, count(*) FILTER (WHERE revoked_at IS NULL AND status='GRANTED' AND expires_at > now()) AS active
FROM public.atlas_actor_workspace_source_grants_v1;
WITH t AS (
  SELECT c.relative_path, c.source_revision
  FROM public.codebase_chunk_eg2_embeddings e
  JOIN public.codebase_chunk_index c ON c.id = e.source_id
  WHERE e.representation_id = 'semantic_768_eg2_trt_rtx_v1'
    AND e.input_sha256 = encode(sha256(convert_to('title: sveltekit-frontend/' || c.relative_path || ' | text: ' || btrim(c.content, E' \t\r\n'), 'UTF8')), 'hex')
)
SELECT count(*) AS prefixed_rows_sql_trim,
       count(*) FILTER (WHERE source_revision IS NOT NULL) AS with_source_revision,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.atlas_workspace_source_bindings b
          WHERE b.repo_id='deeds-web-app' AND b.canonical_source_ref IN (t.relative_path, 'sveltekit-frontend/' || t.relative_path))) AS with_any_binding,
       count(DISTINCT relative_path) AS files
FROM t;
ROLLBACK;
