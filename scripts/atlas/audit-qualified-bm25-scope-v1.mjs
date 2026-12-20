import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';

const [receiptPath, output] = process.argv.slice(2);
if (!receiptPath || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('SCRATCH_OUTPUT_REQUIRED');
const sha = b => createHash('sha256').update(b).digest('hex');
const receipt = JSON.parse(readFileSync(receiptPath));
if (receipt.schema !== 'atlas.eg2-source-byte-qualification.v1' || receipt.writesPerformed !== false ||
    !/^sha256:[a-f0-9]{64}$/.test(receipt.workspaceRevision ?? '')) throw Error('SOURCE_RECEIPT_INVALID');
const bytes = readFileSync(receipt.evidencePath);
if (sha(bytes) !== receipt.evidenceSha256) throw Error('SOURCE_EVIDENCE_CHECKSUM_MISMATCH');
const eligible = bytes.toString('utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse).filter(r => r.verified === true);
// The receipt may describe the full corpus. Bound the database audit to its first
// 100 verified rows in receipt order and report the sampling scope explicitly.
const samples = eligible.slice(0, 100);
if (!samples.length || samples.some(r => r.workspaceRevision !== receipt.workspaceRevision || !r.chunkRowId) ||
    new Set(samples.map(r => r.chunkRowId)).size !== samples.length)
  throw Error('SOURCE_SAMPLE_INVALID');
const { Client } = createRequire(path.join(REPO_ROOT, 'sveltekit-frontend/package.json'))('pg');
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()),
  options: '-c default_transaction_read_only=on -c statement_timeout=15000' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const mode = (await db.query('SHOW transaction_read_only')).rows[0].transaction_read_only;
  if (mode !== 'on') throw Error('READ_ONLY_REQUIRED');
  const { rows } = await db.query(`SELECT c.id::text, c.source_ref, c.source_revision, c.workspace_revision AS stored_workspace,
    (SELECT count(*)::int FROM atlas_workspace_source_bindings b WHERE b.repo_id='deeds-web-app'
      AND b.canonical_source_ref=c.source_ref AND b.source_revision=c.source_revision AND b.workspace_revision=$2) AS requested_bindings,
    (SELECT count(*)::int FROM atlas_packet_chunk_lineage l WHERE l.chunk_row_id=c.id AND l.revision_status='PROVEN'
      AND l.membership_status IN ('EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER')) AS exact_memberships,
    (SELECT count(*)::int FROM atlas_packet_chunk_lineage l JOIN atlas_packets p ON p.packet_key=l.packet_key
      WHERE l.chunk_row_id=c.id AND l.revision_status='PROVEN' AND l.membership_status IN ('EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER')
      AND l.canonical_chunk_id=c.chunk_id AND l.source_ref=c.source_ref AND l.source_revision=c.source_revision
      AND p.source_ref=l.source_ref AND p.source_revision=l.source_revision AND p.workspace_revision_key=$2
      AND p.lineage_binding_checksum=c.lineage_binding_checksum AND coalesce(l.lineage_producer_revision,'')<>'') AS requested_packet_memberships,
    (SELECT count(*)::int FROM atlas_packet_chunk_lineage l JOIN atlas_packets p ON p.packet_key=l.packet_key
      WHERE l.chunk_row_id=c.id AND l.revision_status='PROVEN' AND l.membership_status IN ('EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER')
      AND l.canonical_chunk_id=c.chunk_id AND l.source_ref=c.source_ref AND l.source_revision=c.source_revision
      AND p.source_ref=l.source_ref AND p.source_revision=l.source_revision AND p.workspace_revision_key=c.workspace_revision
      AND p.lineage_binding_checksum=c.lineage_binding_checksum AND coalesce(l.lineage_producer_revision,'')<>'') AS stored_packet_memberships
    FROM codebase_chunk_index c WHERE c.id=ANY($1::uuid[]) ORDER BY c.id`,
    [samples.map(r => r.chunkRowId), receipt.workspaceRevision]);
  const byId = new Map(samples.map(r => [r.chunkRowId, r]));
  const observations = rows.map(r => ({ ...r, sourceMatches: r.source_ref === byId.get(r.id)?.sourceRef &&
    r.source_revision === byId.get(r.id)?.sourceRevision, storedWorkspaceMatches: r.stored_workspace === receipt.workspaceRevision }));
  const report = { schema: 'atlas.qualified-bm25-scope-audit.v1', requestedWorkspace: receipt.workspaceRevision,
    evidenceSha256: receipt.evidenceSha256, eligibleCount: eligible.length, samplePolicy: 'FIRST_100_VERIFIED_IN_RECEIPT_ORDER',
    sampleCount: samples.length, rowCount: rows.length,
    storedWorkspaceMatches: observations.filter(r => r.storedWorkspaceMatches).length,
    requestedBindingMatches: observations.filter(r => r.requested_bindings === 1).length,
    exactMembershipMatches: observations.filter(r => r.exact_memberships === 1).length,
    requestedPacketMembershipMatches: observations.filter(r => r.requested_packet_memberships === 1).length,
    storedPacketMembershipMatches: observations.filter(r => r.stored_packet_memberships === 1).length,
    observations, limitation: 'Source binding and membership counts do not prove packet serving admission.', writesPerformed: false };
  await db.query('ROLLBACK');
  const json = JSON.stringify(report, null, 2);
  writeFileSync(output, json, { flag: 'wx' });
  console.log(JSON.stringify({ output, sha256: sha(json), sampleCount: report.sampleCount, rowCount: report.rowCount,
    storedWorkspaceMatches: report.storedWorkspaceMatches, requestedBindingMatches: report.requestedBindingMatches,
    exactMembershipMatches: report.exactMembershipMatches }));
} finally { await db.query('ROLLBACK').catch(() => {}); await db.end(); }
