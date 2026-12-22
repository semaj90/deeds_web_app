-- Read-only: which workspace revision binds the prefixed-title rows, and what past grants looked like.
BEGIN READ ONLY;
WITH t AS (
  SELECT c.relative_path, c.file_content_hash
  FROM public.codebase_chunk_eg2_embeddings e JOIN public.codebase_chunk_index c ON c.id = e.source_id
  WHERE e.representation_id = 'semantic_768_eg2_trt_rtx_v1'
    AND e.input_sha256 = encode(sha256(convert_to('title: sveltekit-frontend/' || c.relative_path || ' | text: ' || btrim(c.content, E' \t\r\n'), 'UTF8')), 'hex')
)
SELECT b.workspace_revision, count(*) AS rows, count(DISTINCT t.relative_path) AS files,
  count(*) FILTER (WHERE replace(b.source_revision,'sha256:','') = replace(t.file_content_hash,'sha256:','')) AS rows_file_hash_matches,
  bool_or(b.canonical_source_ref LIKE 'sveltekit-frontend/%') AS uses_prefixed_ref
FROM t JOIN public.atlas_workspace_source_bindings b ON b.repo_id='deeds-web-app'
  AND b.canonical_source_ref IN (t.relative_path, 'sveltekit-frontend/' || t.relative_path)
GROUP BY 1 ORDER BY 2 DESC LIMIT 6;
SELECT status, operation_scope, issued_by, actor_id, expires_at, jsonb_array_length(to_jsonb(permitted_source_refs)) AS refs
FROM public.atlas_actor_workspace_source_grants_v1 ORDER BY issued_at DESC LIMIT 3;
ROLLBACK;
