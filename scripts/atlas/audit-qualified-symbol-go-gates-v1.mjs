import pg from 'pg';
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const [query, output] = process.argv.slice(2);
if (!query || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('INVALID_ARGUMENTS');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), options: '-c default_transaction_read_only=on -c statement_timeout=15000' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const { rows } = await db.query(`SELECT v.symbol_version_id, v.source_ref, v.source_revision, v.workspace_revision,
    p.packet_key, p.metadata->'canonical_packet_admission' AS admission,
    c.id::text AS chunk_row_id, c.metadata->'source_span' AS span, c.content_hash,
    EXISTS (SELECT 1 FROM atlas_ast_nodes a WHERE a.tree_node_id=v.upstream_node_id AND a.source_revision=v.source_revision) AS ast_node_revision_match,
    EXISTS (SELECT 1 FROM graphify_execution_authority ea JOIN graphify_executions e ON e.execution_id=ea.execution_id
      WHERE e.execution_id::text=p.metadata->'canonical_packet_admission'->>'executionId'
      AND ea.workspace_revision::text=v.workspace_revision AND e.canonical_authority IS TRUE
      AND ea.authority_state IN ('SELECTED','LEGACY_IMPORTED')) AS execution_authority
    FROM atlas_symbol_versions v JOIN atlas_symbol_registry s ON s.stable_symbol_id=v.stable_symbol_id AND s.status='active'
    JOIN atlas_packet_chunk_lineage l ON l.packet_key=v.packet_key AND l.source_ref=v.source_ref AND l.source_revision=v.source_revision AND l.revision_status='PROVEN'
    JOIN codebase_chunk_index c ON c.id=l.chunk_row_id AND c.chunk_id=l.canonical_chunk_id AND c.source_ref=v.source_ref
      AND c.source_revision=v.source_revision AND c.workspace_revision=v.workspace_revision
    JOIN atlas_packets p ON p.packet_key=l.packet_key AND p.source_ref=v.source_ref AND p.source_revision=v.source_revision AND p.workspace_revision_key=v.workspace_revision
    WHERE v.qualified_name=$1 ORDER BY v.symbol_version_id,c.id LIMIT 257`, [query]);
  if (rows.length > 256) throw Error('COHORT_OVERFLOW');
  const results = rows.map(r => ({ symbolVersionId: r.symbol_version_id, sourceRef: r.source_ref,
    sourceRevision: r.source_revision, workspaceRevision: r.workspace_revision, packetKey: r.packet_key,
    chunkRowId: r.chunk_row_id, gates: {
      packetAdmissionPresent: Boolean(r.admission?.packetRevision && r.admission?.bindingChecksum),
      admittedExecutionReferencePresent: Boolean(r.admission?.executionId),
      executionAuthority: r.execution_authority,
      astNodeRevisionMatch: r.ast_node_revision_match,
      sourceSpanDescriptorPresent: Boolean(r.span),
      supportedSpanMethod: ['EXACT_PRODUCER_BYTE_RANGE','UNIQUE_EXACT_CONTENT_MATCH','UNIQUE_CRLF_TO_LF_NORMALIZED_MATCH'].includes(r.span?.method),
      storedContentDigestPresent: Boolean(r.content_hash),
    } }));
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.symbol-go-gate-inventory.v1', query, rows: results.length, results,
    scope: 'PRESENCE_SCREEN_ONLY', productionAdmission: false, writesPerformed: false };
  const data = JSON.stringify(report, null, 2);
  writeFileSync(output, data, { flag: 'wx' });
  console.log(JSON.stringify({ output, rows: results.length, sha256: createHash('sha256').update(data).digest('hex') }));
} finally { await db.query('ROLLBACK').catch(() => {}); await db.end(); }
