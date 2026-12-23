import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const digestHex = value => typeof value === 'string' ? value.replace(/^sha256:/, '') : null;
const raw = readFileSync('.tmp/review/wave48-authenticated-bm25-v1.json');
const probe = JSON.parse(raw);
if (!probe.assessment.deployedQualifiedProof || probe.unauthenticatedStatus !== 401 ||
    probe.results.length !== 4 || 'sha256:' + sha(readFileSync(probe.scope.sourceRef)) !== probe.scope.sourceRevision)
  throw Error('PROBE_BINDING_INVALID');
const { Client } = createRequire(resolve('sveltekit-frontend/package.json'))('pg');
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()),
  options: '-c default_transaction_read_only=on -c statement_timeout=15000' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const mode = (await db.query('SHOW transaction_read_only')).rows[0].transaction_read_only;
  if (mode !== 'on') throw Error('READ_ONLY_REQUIRED');
  const observations = [];
  for (const hit of probe.results) {
    const { rows } = await db.query(`SELECT c.id::text, c.chunk_id, c.source_ref, c.source_revision,
      c.content_hash, c.lineage_binding_checksum, p.lineage_binding_checksum AS packet_checksum,
      l.membership_status, l.revision_status, l.lineage_producer_revision
      FROM codebase_chunk_index c JOIN atlas_packet_chunk_lineage l
        ON l.chunk_row_id=c.id AND l.canonical_chunk_id=c.chunk_id
        AND l.source_ref=c.source_ref AND l.source_revision=c.source_revision
      JOIN atlas_packets p ON p.packet_key=l.packet_key AND p.source_ref=l.source_ref
        AND p.source_revision=l.source_revision AND p.workspace_revision_key=c.workspace_revision
      JOIN atlas_workspace_source_bindings b ON b.repo_id='deeds-web-app'
        AND b.canonical_source_ref=l.source_ref AND b.source_revision=l.source_revision AND b.workspace_revision=$3
      WHERE c.id=$1::uuid AND l.packet_key=$2`, [hit.id, hit.packet_key, probe.scope.workspaceRevision]);
    const r = rows[0];
    const matched = rows.length === 1 && r.chunk_id === hit.canonical_chunk_id &&
      r.source_ref === hit.source_ref && r.source_revision === hit.source_revision &&
      digestHex(r.content_hash) === digestHex(hit.content_hash) && !!r.lineage_binding_checksum &&
      r.lineage_binding_checksum === r.packet_checksum && r.revision_status === 'PROVEN' &&
      ['EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER'].includes(r.membership_status) && !!r.lineage_producer_revision;
    const rawCounts = (await db.query(`SELECT
      (SELECT count(*)::int FROM codebase_chunk_index WHERE id=$1::uuid) AS chunks,
      (SELECT count(*)::int FROM atlas_packet_chunk_lineage WHERE chunk_row_id=$1::uuid AND packet_key=$2) AS lineage,
      (SELECT count(*)::int FROM atlas_workspace_source_bindings WHERE repo_id='deeds-web-app'
        AND canonical_source_ref=$4 AND source_revision=$5 AND workspace_revision=$3) AS bindings`,
      [hit.id, hit.packet_key, probe.scope.workspaceRevision, hit.source_ref, hit.source_revision])).rows[0];
    const details = (await db.query(`SELECT c.chunk_id, c.source_ref, c.source_revision, c.content_hash,
      c.workspace_revision, c.lineage_binding_checksum, l.canonical_chunk_id, l.source_ref AS lineage_ref,
      l.source_revision AS lineage_revision, l.membership_status, l.revision_status,
      l.lineage_producer_revision, p.source_ref AS packet_ref, p.source_revision AS packet_revision,
      p.workspace_revision_key AS packet_workspace, p.lineage_binding_checksum AS packet_checksum
      FROM codebase_chunk_index c JOIN atlas_packet_chunk_lineage l ON l.chunk_row_id=c.id
      LEFT JOIN atlas_packets p ON p.packet_key=l.packet_key WHERE c.id=$1::uuid AND l.packet_key=$2`,
      [hit.id, hit.packet_key])).rows[0];
    observations.push({ id: hit.id, matchingRows: rows.length, matched, rawCounts,
      checks: details ? { chunk: details.chunk_id === hit.canonical_chunk_id,
        source: details.source_ref === hit.source_ref, revision: details.source_revision === hit.source_revision,
        hash: digestHex(details.content_hash) === digestHex(hit.content_hash), lineageChunk: details.canonical_chunk_id === details.chunk_id,
        lineageSource: details.lineage_ref === details.source_ref, lineageRevision: details.lineage_revision === details.source_revision,
        packetSource: details.packet_ref === details.source_ref, packetRevision: details.packet_revision === details.source_revision,
        packetWorkspace: details.packet_workspace === details.workspace_revision,
        checksum: !!details.lineage_binding_checksum && details.lineage_binding_checksum === details.packet_checksum,
        status: details.revision_status, membership: details.membership_status, producer: !!details.lineage_producer_revision } : null });
  }
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.wave48.authenticated-bm25-readback.v1', inputSha256: sha(raw),
    observations, matched: observations.filter(x => x.matched).length, workspaceAdmission: false,
    productionAdmission: false, writesPerformed: false };
  writeFileSync('.tmp/review/wave48-authenticated-bm25-readback-v5.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ matched: report.matched, total: observations.length }));
  if (report.matched !== observations.length) process.exitCode = 1;
} finally {
  await db.query('ROLLBACK').catch(() => {});
  await db.end();
}
