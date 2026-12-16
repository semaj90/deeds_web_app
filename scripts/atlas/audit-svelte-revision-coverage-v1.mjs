import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const repoId = process.argv.find(a => a.startsWith('--repo-id='))?.slice(10);
const workspaceRevision = process.argv.find(a => a.startsWith('--workspace-revision='))?.slice(21) ?? null;
const workspaceId = process.argv.find(a => a.startsWith('--workspace-id='))?.slice(15) ?? null;
if (!repoId) throw new Error('REPO_ID_REQUIRED');
if (workspaceRevision && !/^sha256:[a-f0-9]{64}$/.test(workspaceRevision)) throw new Error('WORKSPACE_REVISION_INVALID');
if (workspaceId && !/^[0-9a-f-]{36}$/i.test(workspaceId)) throw new Error('WORKSPACE_ID_INVALID');
const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await client.connect();
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query("SET LOCAL statement_timeout = '30s'");
  const result = await client.query(`
    WITH bindings AS MATERIALIZED (
      SELECT DISTINCT canonical_source_ref, source_revision, workspace_revision, content_digest
      FROM public.atlas_workspace_source_bindings
      WHERE repo_id = $1 AND canonical_source_ref LIKE '%.svelte'
        AND ($2::text IS NULL OR workspace_revision = $2)
    ), repositories AS MATERIALIZED (
      SELECT repository_id FROM public.atlas_repository_identity WHERE source_authority_repo_id = $1
    ), ast AS MATERIALIZED (
      SELECT DISTINCT lower(replace(relative_path, '\\', '/')) AS path, relative_path, source_revision, workspace_id, source_content_hash
      FROM public.atlas_ast_nodes WHERE repo_id IN (SELECT repository_id FROM repositories) AND parser_language = 'svelte'
    )
    SELECT count(*)::int AS admitted_source_file_bindings,
      count(*) FILTER (WHERE b.source_revision IS NULL OR b.workspace_revision IS NULL)::int AS missing_revision,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.codebase_chunk_index c
        WHERE c.source_ref = b.canonical_source_ref AND c.source_revision = b.source_revision
          AND c.workspace_revision = b.workspace_revision))::int AS matching_chunk_identity_and_revision,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.codebase_chunk_index c
        WHERE c.source_ref = b.canonical_source_ref AND c.source_revision = b.source_revision))::int AS matching_chunk_source_revision_without_workspace,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM ast a WHERE a.path = regexp_replace(lower(b.canonical_source_ref), $3, '')))::int AS matching_ast_path_only,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM ast a WHERE a.path = regexp_replace(lower(b.canonical_source_ref), $3, '')
        AND a.source_revision = b.source_revision))::int AS matching_source_revision_ast,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM ast a WHERE a.path = regexp_replace(lower(b.canonical_source_ref), $3, '')
        AND a.source_revision = b.source_revision
        AND regexp_replace(lower(a.source_content_hash), $4, '') = regexp_replace(lower(b.content_digest), $4, '')))::int AS matching_source_digest_ast,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM ast a WHERE a.path = regexp_replace(lower(b.canonical_source_ref), $3, '')
        AND a.source_revision = b.source_revision
        AND regexp_replace(lower(a.source_content_hash), $4, '') = regexp_replace(lower(b.content_digest), $4, '')
        AND ($5::text IS NULL OR a.workspace_id = $5)))::int AS matching_revision_digest_workspace_ast,
      (SELECT count(*)::int FROM ast WHERE source_revision IS NULL) AS ast_nodes_missing_source_revision,
      (SELECT count(*)::int FROM ast WHERE workspace_id IS NULL) AS ast_nodes_missing_workspace_id,
      count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM ast a WHERE a.path = regexp_replace(lower(b.canonical_source_ref), $3, '')
        AND a.source_revision = b.source_revision
        AND regexp_replace(lower(a.source_content_hash), $4, '') = regexp_replace(lower(b.content_digest), $4, '')
        AND ($5::text IS NULL OR a.workspace_id = $5)))::int AS unverified
    FROM bindings b`, [repoId, workspaceRevision, '^sveltekit-frontend/', '^sha256:', workspaceId]);
  const nullPackets = await client.query(`
    SELECT source_kind, packet_type, count(*)::int AS count
    FROM public.atlas_packets p WHERE p.tree_node_id IS NULL
      AND EXISTS (SELECT 1 FROM public.atlas_workspace_source_bindings b
      WHERE b.repo_id = $1 AND b.canonical_source_ref = p.source_ref
        AND ($2::text IS NULL OR b.workspace_revision = $2)
          AND b.source_revision = p.source_revision AND b.workspace_revision = p.workspace_revision_key)
    GROUP BY source_kind, packet_type ORDER BY count DESC, source_kind, packet_type`, [repoId, workspaceRevision]);
  const report = { schema: 'atlas.svelte-revision-coverage.v2', repoId, workspaceRevision, workspaceId, readOnly: true,
    scope: 'Exact repository/source/workspace binding; AST workspace_id is compared only with the separately supplied workspace UUID, never with workspace_revision',
    counts: result.rows[0], nullNodePacketKinds: nullPackets.rows, canonicalAuthority: false };
  const bytes = JSON.stringify(report, null, 2);
  mkdirSync('.tmp/review', { recursive: true });
  writeFileSync('.tmp/review/svelte-revision-coverage-v2.json', bytes);
  console.log(JSON.stringify({ ...report, sha256: createHash('sha256').update(bytes).digest('hex') }));
} finally {
  try { await client.query('ROLLBACK'); } finally { await client.end(); }
}
