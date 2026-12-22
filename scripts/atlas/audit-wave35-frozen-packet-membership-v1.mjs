import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const input = readFileSync('.tmp/review/wave35-frozen-lineage-cohort-v2.json');
const cohort = JSON.parse(input.toString('utf8').replace(/^\uFEFF/, ''));
const dense = JSON.parse(readFileSync('.tmp/review/wave35-task-eg2-mrl-diagnostic-v2.json', 'utf8'));
if (cohort.candidates.length !== 64 || dense.queryCount !== 500) throw Error('SCOPE_INVALID');
const sample = JSON.parse(readFileSync('.tmp/review/lineage-query-replay-v10.json', 'utf8').replace(/^\uFEFF/, '')).corpusManifest;
if (sample.length !== 64 || new Set(sample.map(r => r.rowId)).size !== 64) throw Error('SAMPLE_INVALID');
if (sample.some((r, i) => r.canonicalId !== cohort.candidates[i]?.canonicalId
  || r.sourceRevision !== cohort.candidates[i]?.sourceRevision
  || r.workspaceRevision !== cohort.candidates[i]?.workspaceRevision)) throw Error('COHORT_MISMATCH');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await db.connect();
let rows;
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  rows = (await db.query(`SELECT l.chunk_row_id::text, l.canonical_chunk_id, l.packet_key,
    l.source_ref, l.source_revision, l.membership_status, l.revision_status, l.lineage_producer_revision,
    p.source_ref AS packet_source_ref, p.source_revision AS packet_source_revision,
    p.workspace_revision_key AS packet_workspace_revision,
    (SELECT count(*)::int FROM public.atlas_observation_feature_rows f
      WHERE f.packet_key=l.packet_key AND f.source_ref=l.source_ref
        AND f.source_revision=l.source_revision AND f.workspace_revision=p.workspace_revision_key
        AND f.source_version_receipt_id IS NOT NULL AND f.registry_revision IS NOT NULL
        AND f.representation_id IS NOT NULL AND f.representation_revision IS NOT NULL) AS qualified_static_rows,
    c.chunk_id, c.source_ref AS chunk_source_ref, c.source_revision AS chunk_source_revision,
    c.workspace_revision AS chunk_workspace_revision, c.content
    FROM public.atlas_packet_chunk_lineage l
    JOIN public.codebase_chunk_index c ON c.id=l.chunk_row_id
    JOIN public.atlas_packets p ON p.packet_key=l.packet_key
    WHERE l.chunk_row_id=ANY($1::uuid[])
    ORDER BY l.chunk_row_id,l.packet_key LIMIT 1025`, [sample.map(r => r.rowId)])).rows;
  await db.query('ROLLBACK');
} finally { await db.end(); }
if (rows.length > 1024) throw Error('MEMBERSHIP_LIMIT');
const byId = new Map();
for (const r of rows) {
  const list = byId.get(r.chunk_row_id) ?? [];
  list.push(r); byId.set(r.chunk_row_id, list);
}
const results = sample.map(m => {
  const matches = (byId.get(m.rowId) ?? []).filter(r =>
    r.canonical_chunk_id === m.canonicalId && r.chunk_id === m.canonicalId
    && r.source_ref === m.sourceRef && r.packet_source_ref === m.sourceRef && r.chunk_source_ref === m.sourceRef
    && r.source_revision === m.sourceRevision && r.packet_source_revision === m.sourceRevision
    && r.chunk_source_revision === m.sourceRevision && r.packet_workspace_revision === m.workspaceRevision
    && r.chunk_workspace_revision === m.workspaceRevision && sha(r.content) === m.contentSha256
    && ['EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER'].includes(r.membership_status)
    && r.revision_status === 'PROVEN' && Boolean(r.lineage_producer_revision?.trim()));
  return { rowId: m.rowId, canonicalId: m.canonicalId, qualifiedPacketKeys: matches.map(r => r.packet_key),
    staticRowCounts: matches.map(r => r.qualified_static_rows),
    status: matches.length === 1 ? 'EXACT_MEMBERSHIP_CANDIDATE' : matches.length ? 'AMBIGUOUS' : 'NO_PROVEN_MEMBERSHIP' };
});
const report = { schema: 'atlas.wave35.frozen-packet-membership-audit.v1', inputSha256: sha(input),
  staticBindingCandidates: results.filter(r => r.staticRowCounts.length === 1 && r.staticRowCounts[0] === 1).length,
  readOnly: true, results, counts: Object.fromEntries(['EXACT_MEMBERSHIP_CANDIDATE','AMBIGUOUS','NO_PROVEN_MEMBERSHIP']
    .map(s => [s, results.filter(r => r.status === s).length])),
  canonicalAuthority: false, productionAdmission: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-frozen-packet-membership-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report.counts));
