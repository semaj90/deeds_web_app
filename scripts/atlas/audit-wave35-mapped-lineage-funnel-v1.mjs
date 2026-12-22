import pg from 'pg';
import { writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const workspace = process.argv[2], repo = process.argv[3];
if (!/^sha256:[a-f0-9]{64}$/.test(workspace ?? '') || !repo) throw Error('SCOPE_REQUIRED');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis: 5000, statement_timeout: 20000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  // The existing EG2 owner permits a single src/ mapping for card IDs, only
  // when no exact stored-path binding exists. Require matching revisions.
  const rows = (await db.query(`WITH packets AS MATERIALIZED (
    SELECT p.packet_key,p.source_ref,p.source_revision,p.workspace_revision_key,p.lineage_binding_checksum
    FROM public.atlas_packets p WHERE p.workspace_revision_key=$1 AND NOT EXISTS (
      SELECT 1 FROM public.atlas_packet_chunk_lineage l WHERE l.packet_key=p.packet_key)
  ), mapped AS (
    SELECT p.packet_key,c.id, c.source_ref AS chunk_ref, b.canonical_source_ref AS bound_ref
    FROM packets p JOIN public.codebase_chunk_index c
      ON c.source_revision=p.source_revision AND c.workspace_revision=p.workspace_revision_key
      AND c.lineage_binding_checksum=p.lineage_binding_checksum
      AND (c.source_ref=p.source_ref OR (c.chunk_id LIKE 'card:%' AND p.source_ref LIKE 'src/%'
        AND c.source_ref='sveltekit-frontend/' || p.source_ref))
    JOIN public.atlas_workspace_source_bindings b ON b.canonical_source_ref=c.source_ref
      AND b.source_revision=c.source_revision AND b.workspace_revision=c.workspace_revision AND b.repo_id=$2
      AND b.binding_checksum IS NOT NULL
  ) SELECT CASE WHEN chunk_ref=bound_ref THEN 'EXACT_BOUND' ELSE 'UNRESOLVED' END AS binding,
    count(DISTINCT packet_key)::int AS packets,count(DISTINCT id)::int AS chunk_rows
    FROM mapped GROUP BY 1 ORDER BY 1`, [workspace, repo])).rows;
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.wave35.mapped-lineage-funnel.v1', workspace, repo, rows,
    caveat: 'Path equivalence alone does not establish complete packet membership or admission',
    writesPerformed: false, canonicalAuthority: false, productionAdmission: false };
  writeFileSync('.tmp/review/wave35-mapped-lineage-funnel-v1.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(rows));
} finally { await db.end(); }
