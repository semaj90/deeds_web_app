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
  const rows = (await db.query(`WITH eligible AS MATERIALIZED (
    SELECT p.packet_key,p.source_ref,p.source_revision,p.workspace_revision_key,p.lineage_binding_checksum
    FROM public.atlas_packets p WHERE p.workspace_revision_key=$1 AND NOT EXISTS (
      SELECT 1 FROM public.atlas_packet_chunk_lineage l WHERE l.packet_key=p.packet_key)
    AND EXISTS (SELECT 1 FROM public.atlas_workspace_source_bindings b WHERE b.canonical_source_ref=p.source_ref
      AND b.source_revision=p.source_revision AND b.workspace_revision=p.workspace_revision_key
      AND b.repo_id=$2 AND b.binding_checksum IS NOT NULL)
  ), sizes AS (
    SELECT p.packet_key,count(c.id)::int AS members FROM eligible p LEFT JOIN public.codebase_chunk_index c
      ON c.source_ref=p.source_ref AND c.source_revision=p.source_revision AND c.workspace_revision=p.workspace_revision_key
      AND c.lineage_binding_checksum=p.lineage_binding_checksum GROUP BY p.packet_key
  ) SELECT CASE WHEN members=0 THEN 'ZERO' WHEN members<=8 THEN '1_8' WHEN members<=64 THEN '9_64'
      WHEN members<=512 THEN '65_512' ELSE 'OVER_512' END AS bucket,
      count(*)::int AS packets,sum(members)::int AS members FROM sizes GROUP BY 1 ORDER BY 1`, [workspace, repo])).rows;
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.wave35.lineage-canary-funnel.v1', workspace, repo, rows,
    writesPerformed: false, canonicalAuthority: false };
  writeFileSync('.tmp/review/wave35-lineage-canary-funnel-v1.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(rows));
} finally { await db.end(); }
