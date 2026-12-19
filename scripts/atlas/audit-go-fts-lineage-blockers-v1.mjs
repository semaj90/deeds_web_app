import pg from 'pg';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const [input, output] = process.argv.slice(2);
if (!input || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw new Error('SCRATCH_OUTPUT_REQUIRED');
const bytes = readFileSync(input);
const ids = JSON.parse(bytes).search?.results?.map(r => r.id) ?? [];
if (!ids.length || ids.length > 100 || new Set(ids).size !== ids.length || ids.some(id => !/^[a-f0-9-]{36}$/i.test(id))) throw new Error('INVALID_COHORT');
const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()),
  options: '-c default_transaction_read_only=on -c statement_timeout=10000' });
await client.connect();
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const rows = (await client.query(`
    SELECT c.id::text AS id, c.source_ref IS NOT NULL AND c.source_ref <> '' AS has_source_ref,
      c.source_revision IS NOT NULL AND c.source_revision <> '' AS has_source_revision,
      c.workspace_revision IS NOT NULL AND c.workspace_revision <> '' AS has_workspace_revision,
      count(DISTINCT l.id)::int AS lineage_rows,
      count(DISTINCT l.id) FILTER (WHERE l.revision_status = 'PROVEN')::int AS proven_rows,
      count(DISTINCT l.id) FILTER (WHERE l.revision_status = 'PROVEN' AND b.canonical_source_ref IS NOT NULL)::int AS bound_rows,
      count(DISTINCT l.id) FILTER (WHERE l.revision_status = 'PROVEN' AND p.packet_key IS NOT NULL
        AND p.source_ref = c.source_ref AND p.source_revision = c.source_revision
        AND p.workspace_revision_key = c.workspace_revision AND l.canonical_chunk_id = c.chunk_id)::int AS exact_packet_rows,
      array_remove(array_agg(DISTINCT l.revision_status), NULL) AS revision_statuses,
      array_remove(array_agg(DISTINCT l.membership_status), NULL) AS membership_statuses
    FROM public.codebase_chunk_index c
    LEFT JOIN public.atlas_packet_chunk_lineage l ON l.chunk_row_id = c.id
    LEFT JOIN public.atlas_packets p ON p.packet_key = l.packet_key
    LEFT JOIN public.atlas_workspace_source_bindings b ON b.repo_id = 'deeds-web-app'
      AND b.canonical_source_ref = l.source_ref AND b.source_revision = l.source_revision
      AND b.workspace_revision = c.workspace_revision
    WHERE c.id = ANY($1::uuid[]) GROUP BY c.id ORDER BY c.id`, [ids])).rows;
  await client.query('ROLLBACK');
  const report = { schema: 'atlas.go-fts-lineage-blockers.v1', inputSha256: createHash('sha256').update(bytes).digest('hex'),
    requested: ids.length, found: rows.length, rows, writesPerformed: false, promotionAuthorized: false };
  const out = JSON.stringify(report, null, 2);
  writeFileSync(output, out, { flag: 'wx' });
  console.log(JSON.stringify({ output, found: rows.length, rows, sha256: createHash('sha256').update(out).digest('hex') }));
} finally { try { await client.query('ROLLBACK'); } finally { await client.end(); } }
