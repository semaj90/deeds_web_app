import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const [input, expected, output] = process.argv.slice(2);
const sha = b => createHash('sha256').update(b).digest('hex');
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '') || !/^[a-f0-9]{64}$/.test(expected ?? '')) throw Error('SCOPE_REQUIRED');
const bytes = readFileSync(input);
if (sha(bytes) !== expected) throw Error('REPLAY_DIGEST_MISMATCH');
const replay = JSON.parse(bytes);
const refs = replay.verifiedCodeSpans.map(s => {
  const matches = replay.code.refs.filter(r => r.canonicalChunkId === s.canonicalChunkId
    && r.sourceRef === s.sourceRef && r.sourceRevision === s.sourceRevision);
  if (matches.length !== 1) throw Error('REPLAY_SOURCE_BINDING_AMBIGUOUS');
  return matches[0];
});
if (!refs.length || refs.length > 8 || new Set(refs.map(r => r.workspaceRevision)).size !== 1) throw Error('CANDIDATE_SCOPE_INVALID');
const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('pg');
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), options: '-c default_transaction_read_only=on' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='30s'");
  const profile = (await db.query("SELECT current_database() database, current_setting('transaction_read_only') read_only")).rows[0];
  if (profile.database !== 'legal_ai_db' || profile.read_only !== 'on') throw Error('DB_PROFILE_MISMATCH');
  const rows = (await db.query(`WITH requested AS (
    SELECT * FROM jsonb_to_recordset($1::jsonb) AS r("canonicalChunkId" text,"sourceRef" text,"sourceRevision" text,"workspaceRevision" text)
  ), bound AS (
    SELECT DISTINCT r.*, c.id::text AS chunk_id FROM requested r
    JOIN public.codebase_chunk_index c ON c.chunk_id=r."canonicalChunkId" AND c.source_ref=r."sourceRef"
      AND c.source_revision=r."sourceRevision" AND c.workspace_revision=r."workspaceRevision"
    JOIN public.atlas_packet_chunk_lineage l ON l.chunk_row_id=c.id AND l.canonical_chunk_id=c.chunk_id
      AND l.source_ref=c.source_ref AND l.source_revision=c.source_revision AND l.revision_status='PROVEN'
  ) SELECT b.*, h.hyperedge_id::text edge_id, h.graph_revision, h.workspace_revision, h.source_revision,
    h.lifecycle, h.relation_type, h.checksum, h.evidence_refs,
    (SELECT jsonb_agg(jsonb_build_object('id',m.member_id,'type',m.member_type,'role',m.member_role,'ordinal',m.ordinal)
      ORDER BY m.ordinal,m.member_id) FROM public.atlas_hyperedge_members m WHERE m.hyperedge_id=h.hyperedge_id) members
    FROM bound b LEFT JOIN public.atlas_hyperedge_members hit ON hit.member_id=b.chunk_id AND hit.member_type='codebase_chunk_index' AND hit.member_role='SourceChunk'
    LEFT JOIN public.atlas_hyperedges h ON h.hyperedge_id=hit.hyperedge_id AND h.workspace_revision=b."workspaceRevision"
      AND h.source_revision=b."sourceRevision" AND h.lifecycle='OBSERVED'
    ORDER BY b.chunk_id,h.hyperedge_id LIMIT 65`, [JSON.stringify(refs)])).rows;
  if (rows.length > 64) throw Error('GRAPH_SCOPE_OVERFLOW');
  const valid = rows.filter(r => r.edge_id && r.graph_revision && r.checksum && Array.isArray(r.members)
    && r.members.length >= 3 && r.members.length <= 64 && r.members.every((m, i) => m.ordinal === i));
  const revisions = [...new Set(valid.map(r => r.graph_revision))];
  const edges = [...new Map(valid.map(r => [r.edge_id, { id: r.edge_id, graphRevision: r.graph_revision,
    workspaceRevision: r.workspace_revision, sourceRevision: r.source_revision, lifecycle: r.lifecycle,
    checksum: r.checksum, evidenceRefs: r.evidence_refs, members: r.members }])).values()];
  const report = { schema: 'atlas.mixed-candidate-graph-probe.v1', inputSha256: expected, profile,
    requested: refs.length, bound: new Set(rows.map(r => r.chunk_id)).size, graphRevisions: revisions,
    status: edges.length ? 'OBSERVED_ONLY' : 'NO_REVISION_MATCHED_EDGES', edges,
    canonicalAuthority: false, writesPerformed: false };
  const data = JSON.stringify(report, null, 2); writeFileSync(output, data, { flag: 'wx' });
  console.log(JSON.stringify({ output, sha256: sha(data), requested: refs.length, bound: report.bound, edges: edges.length, status: report.status }));
} finally { await db.query('ROLLBACK').catch(() => {}); await db.end(); }
