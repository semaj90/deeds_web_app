import pg from 'pg';
import { writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

// Count the Go canonical-row predicate, including its repo-bound workspace join.
// This is an inventory, not a source-byte or embedding qualification.
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis: 5000, statement_timeout: 30000 });
try {
  await db.connect();
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw Error('READ_ONLY_DATABASE_REQUIRED');
  const rows = (await db.query(`WITH classified AS (
    SELECT c.id, CASE
      WHEN c.source_ref IS NULL OR c.source_revision IS NULL OR c.workspace_revision IS NULL THEN 'SOURCE_IDENTITY_MISSING'
      WHEN NOT EXISTS (SELECT 1 FROM public.atlas_packet_chunk_lineage l WHERE l.chunk_row_id=c.id)
        THEN 'NO_MEMBERSHIP'
      WHEN NOT EXISTS (SELECT 1 FROM public.atlas_packet_chunk_lineage l
        WHERE l.chunk_row_id=c.id AND l.revision_status='PROVEN' AND l.source_revision=c.source_revision
        AND l.source_ref=c.source_ref AND l.canonical_chunk_id=c.chunk_id
        AND l.membership_status IN ('EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER')
        AND coalesce(l.lineage_producer_revision,'') <> ''
        AND EXISTS (SELECT 1 FROM public.atlas_packets p WHERE p.packet_key=l.packet_key
          AND p.source_ref=l.source_ref AND p.source_revision=l.source_revision
          AND p.workspace_revision_key=c.workspace_revision AND p.lineage_binding_checksum=c.lineage_binding_checksum))
        THEN 'MEMBERSHIP_UNQUALIFIED'
      WHEN NOT EXISTS (SELECT 1 FROM public.atlas_workspace_source_bindings b
        WHERE b.repo_id='deeds-web-app' AND b.canonical_source_ref=c.source_ref
        AND b.source_revision=c.source_revision AND b.workspace_revision=c.workspace_revision)
        THEN 'REPO_WORKSPACE_UNBOUND'
      ELSE 'GO_PREDICATE_MATCH'
    END AS classification, coalesce(c.representation_revision,'') <> '' AS representation_present,
      coalesce(c.lineage_binding_checksum,'') <> '' AND coalesce(c.lineage_producer_revision,'') <> '' AS binding_present
    FROM public.codebase_chunk_index c
  ) SELECT classification, representation_present, binding_present, count(*)::text AS rows FROM classified
    GROUP BY classification, representation_present, binding_present ORDER BY classification, representation_present, binding_present`)).rows;
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.wave35.canonical-lineage-predicate.v1', readOnly: true,
    scope: 'codebase_chunk_index canonical row identity; first failing condition; deeds-web-app',
    rows, sourceBytesVerified: false, writesPerformed: false, productionAdmission: false };
  const output = process.argv[2];
  if (output) {
    if (!/^\.tmp\/review\/wave48-canonical-lineage-census-v\d+\.json$/.test(output)) throw Error('SCRATCH_OUTPUT_REQUIRED');
    writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  }
  console.log(JSON.stringify(report, null, 2));
} finally { await db.end(); }
