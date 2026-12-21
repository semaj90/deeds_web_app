import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const db = new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis:5000,statement_timeout:30000});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const result = await db.query(`SELECT p.workspace_revision_key AS workspace,count(*)::int AS packets
    FROM public.atlas_packets p WHERE EXISTS (
      SELECT 1 FROM public.codebase_chunk_index c JOIN public.atlas_workspace_source_bindings b
        ON b.canonical_source_ref=c.source_ref AND b.source_revision=c.source_revision
        AND b.workspace_revision=c.workspace_revision AND b.repo_id='deeds-web-app'
      WHERE c.source_ref=p.source_ref AND c.source_revision=p.source_revision
        AND c.workspace_revision=p.workspace_revision_key
        AND c.lineage_binding_checksum=p.lineage_binding_checksum AND b.binding_checksum IS NOT NULL)
      AND NOT EXISTS(SELECT 1 FROM public.atlas_packet_chunk_lineage l WHERE l.packet_key=p.packet_key)
    GROUP BY 1 ORDER BY count(*) DESC LIMIT 20`);
  await db.query('ROLLBACK');
  console.log(JSON.stringify(result.rows,null,2));
} finally { await db.end(); }
