import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { derivePacketRevisionV1 } from '../../sveltekit-frontend/src/lib/server/atlas/identity/packet-revision-v1.js';

const root = realpathSync(process.cwd());
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()) });
await client.connect();
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query("SET LOCAL statement_timeout = '30s'");
  const profile = (await client.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  if (profile.database !== 'legal_ai_db' || profile.read_only !== 'on') throw new Error('DB_PROFILE_MISMATCH');
  const census = (await client.query(`
    SELECT count(*)::int AS packet_symbol_rows,
      count(*) FILTER (WHERE p.metadata->'canonical_packet_admission'->>'packetRevision' IS NOT NULL)::int AS stamped_rows,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.atlas_ast_nodes a
        WHERE a.tree_node_id=sv.upstream_node_id AND a.source_revision=p.source_revision))::int AS matching_ast_rows
    FROM public.atlas_packets p
    JOIN public.atlas_symbol_versions sv ON sv.packet_key=p.packet_key AND sv.source_ref=p.source_ref
      AND sv.source_revision=p.source_revision AND sv.workspace_revision=p.workspace_revision_key
  `)).rows[0];
  const { rows } = await client.query(`
    SELECT DISTINCT p.packet_key, p.source_ref, p.source_revision, p.workspace_revision_key,
      p.content_hash AS packet_content_hash, p.metadata->'canonical_packet_admission' AS admission,
      l.source_revision AS lineage_revision, c.source_revision AS chunk_revision,
      c.workspace_revision AS chunk_workspace, c.file_content_hash, c.id::text AS chunk_id,
      sv.symbol_version_id, sv.upstream_node_id, sv.byte_start, sv.byte_end,
      a.source_content_hash, a.start_byte AS node_start, a.end_byte AS node_end
    FROM public.atlas_packets p
    JOIN public.atlas_packet_chunk_lineage l ON l.packet_key=p.packet_key AND l.revision_status='PROVEN' AND l.source_ref=p.source_ref
    JOIN public.codebase_chunk_index c ON c.id=l.chunk_row_id
    JOIN public.atlas_symbol_versions sv ON sv.packet_key=p.packet_key AND sv.source_ref=p.source_ref
      AND sv.source_revision=p.source_revision AND sv.workspace_revision=p.workspace_revision_key
    JOIN public.atlas_ast_nodes a ON a.tree_node_id=sv.upstream_node_id AND a.source_revision=p.source_revision
    WHERE p.source_revision IS NOT NULL AND p.workspace_revision_key IS NOT NULL
      AND p.content_hash ~ '^[a-f0-9]{64}$'
    ORDER BY p.packet_key, c.id::text, sv.symbol_version_id LIMIT 32
  `);
  const results = rows.map((r) => {
    const issues: string[] = [];
    const revision = derivePacketRevisionV1({ packetKey: r.packet_key, sourceRef: r.source_ref,
      sourceRevision: r.source_revision, contentDigest: r.packet_content_hash, packetSchemaRevision: 'atlas-packet-schema-v1' });
    if (!r.admission?.packetRevision) issues.push('PACKET_REVISION_NOT_EMITTED');
    else if (revision.packetRevision !== r.admission.packetRevision) issues.push('PACKET_REVISION_MISMATCH');
    if (r.admission?.workspaceRevision !== r.workspace_revision_key || r.chunk_workspace !== r.workspace_revision_key
      || r.lineage_revision !== r.source_revision || r.chunk_revision !== r.source_revision) issues.push('LINEAGE_MISMATCH');
    try {
      const file = realpathSync(resolve(root, r.source_ref));
      const rel = relative(root, file);
      if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('PATH_OUTSIDE_WORKSPACE');
      const bytes = readFileSync(file);
      if (`sha256:${sha(bytes)}` !== r.source_revision || r.file_content_hash?.replace(/^sha256:/, '') !== sha(bytes)) issues.push('SOURCE_BYTES_MISMATCH');
      const start = Number(r.byte_start), end = Number(r.byte_end);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > bytes.length
        || start < Number(r.node_start) || end > Number(r.node_end)) issues.push('SYMBOL_SPAN_MISMATCH');
    } catch { issues.push('SOURCE_READBACK_UNAVAILABLE'); }
    return { packetKey: r.packet_key, packetRevision: revision.packetRevision, chunkId: r.chunk_id,
      symbolVersionId: r.symbol_version_id, treeNodeId: r.upstream_node_id, issues };
  });
  const report = { schema: 'atlas.packet-ast-binding-probe.v1', profile, census, scope: 'LIMIT_32_READ_ONLY',
    status: results.some(r => !r.issues.length) ? 'DIAGNOSTIC_MATCHES_ONLY' : 'BLOCKED_NO_QUALIFIED_ROWS',
    examined: results.length, matched: results.filter(r => !r.issues.length).length, results,
    canonicalAuthority: false, writesPerformed: false, productionAdmission: false };
  writeFileSync(resolve(root, '.tmp/review/goal-packet-ast-binding-probe-v1.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, results: undefined }));
} finally { try { await client.query('ROLLBACK'); } finally { await client.end(); } }
