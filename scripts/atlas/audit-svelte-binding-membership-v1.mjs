import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { comparePacketMembersV1, indexFrozenMembershipsV1 } from './lib/packet-workspace-rebind-proposal-v1.mjs';

const [input, expectedSha, output] = process.argv.slice(2);
if (!input || !/^[a-f0-9]{64}$/.test(expectedSha ?? '') || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? ''))
  throw Error('INVALID_ARGUMENTS');
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync(input), proposal = JSON.parse(raw);
if (sha(raw) !== expectedSha || proposal.schema !== 'atlas.source-workspace-reuse-diagnostic.v1' ||
    proposal.canonicalAdmission !== false || proposal.writesPerformed !== false) throw Error('PROPOSAL_INTEGRITY_INVALID');
const frozenPaths = [
  'docs/reports/pkt-lineage-current-single-chunk-frozen-proposal-v1.json',
  '.tmp/atlas/pkt-lineage-current-multi-chunk-frozen-proposal-v1.json'
];
const frozen = frozenPaths.map(file => {
  const bytes = readFileSync(file);
  const document = JSON.parse(bytes);
  return { file, sha256: sha(bytes), workspace: document.workspaceRevision, index: indexFrozenMembershipsV1(document) };
});
const ids = proposal.rows.filter(r => r.disposition === 'BIND_PROPOSAL').map(r => r.chunkRowId);
if (!ids.length || new Set(ids).size !== ids.length || ids.length > 10000) throw Error('INVALID_SCOPE');
const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('pg');
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='30s'");
  const identity = (await db.query("SELECT current_database() database,current_setting('transaction_read_only') read_only")).rows[0];
  if (identity.read_only !== 'on') throw Error('READ_ONLY_REQUIRED');
  const links = (await db.query(`SELECT l.packet_key,l.chunk_row_id::text,l.canonical_chunk_id,l.source_ref,
    l.source_revision,l.source_namespace,l.membership_status,l.revision_status,l.lineage_producer_revision,l.evidence_refs,
    p.source_ref packet_source_ref,p.source_revision packet_source_revision,p.workspace_revision_key packet_workspace
    FROM public.atlas_packet_chunk_lineage l LEFT JOIN public.atlas_packets p ON p.packet_key=l.packet_key
    WHERE l.chunk_row_id=ANY($1::uuid[]) ORDER BY l.packet_key,l.chunk_row_id`, [ids])).rows;
  const packetKeys = [...new Set(links.map(l => l.packet_key))];
  const members = packetKeys.length ? (await db.query(`SELECT packet_key,chunk_row_id::text,canonical_chunk_id,
    source_ref,source_revision,source_namespace,membership_status,revision_status,lineage_producer_revision,evidence_refs
    FROM public.atlas_packet_chunk_lineage WHERE packet_key=ANY($1::text[]) ORDER BY packet_key,chunk_row_id`, [packetKeys])).rows : [];
  const chunks = new Map(proposal.rows.filter(r => r.disposition === 'BIND_PROPOSAL').map(r => [r.chunkRowId,r]));
  const project = l => ({ packetKey: l.packet_key, chunkRowId: l.chunk_row_id, canonicalChunkId: l.canonical_chunk_id,
    sourceRef: l.source_ref, sourceRevision: l.source_revision, sourceNamespace: l.source_namespace,
    membershipStatus: l.membership_status, revisionStatus: l.revision_status,
    chunkOrdinal: null, lineageProducerRevision: l.lineage_producer_revision, evidenceRefs: l.evidence_refs });
  const results = ids.map(id => {
    const related = links.filter(l => l.chunk_row_id === id), expected = chunks.get(id);
    const valid = related.length === 1 && related[0].canonical_chunk_id === expected.chunkId &&
      related[0].source_ref === expected.sourceRef && related[0].source_revision === expected.sourceRevision &&
      related[0].revision_status === 'PROVEN' && ['EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER'].includes(related[0].membership_status) &&
      related[0].packet_source_ref === expected.sourceRef && related[0].packet_source_revision === expected.sourceRevision &&
      !!related[0].lineage_producer_revision && Array.isArray(related[0].evidence_refs) && related[0].evidence_refs.length > 0;
    const packet = valid ? related[0].packet_key : null;
    const whole = packet ? members.filter(m => m.packet_key === packet).map(project) : [];
    const unique = packet && comparePacketMembersV1(whole, whole);
    const frozenMatch = packet && frozen.some(f => f.workspace === related[0].packet_workspace &&
      whole.every(m => Array.isArray(m.evidenceRefs) && m.evidenceRefs.length === 1 && m.evidenceRefs[0] === f.file) &&
      comparePacketMembersV1(f.index.get(packet), whole));
    const inScope = whole.every(m => chunks.has(m.chunkRowId) &&
      chunks.get(m.chunkRowId).chunkId === m.canonicalChunkId &&
      chunks.get(m.chunkRowId).sourceRef === m.sourceRef && chunks.get(m.chunkRowId).sourceRevision === m.sourceRevision &&
      m.revisionStatus === 'PROVEN' && ['EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER'].includes(m.membershipStatus));
    return { chunkRowId: id, packetKey: packet, memberCount: whole.length,
      packetWorkspace: valid ? related[0].packet_workspace : null,
      status: !valid ? 'REVIEW_MEMBERSHIP' : !unique || !inScope ? 'REVIEW_WHOLE_PACKET'
        : !frozenMatch ? 'REVIEW_FROZEN_MEMBERSHIP' : 'HISTORICAL_MEMBERSHIP_VERIFIED' };
  });
  await db.query('ROLLBACK');
  const counts = results.reduce((a,r) => (a[r.status]=(a[r.status]??0)+1,a),{});
  const bytes = JSON.stringify({ schema: 'atlas.svelte-binding-membership-audit.v1', inputSha256: expectedSha,
    targetWorkspace: proposal.targetWorkspace, identity, counts, results,
    frozenArtifacts: frozen.map(({file,sha256,workspace}) => ({file,sha256,workspace})), writesPerformed: false,
    canonicalAdmission: false, limitations: ['Historical membership is not target workspace admission.',
      'Whole-packet check requires all members in the proposed cohort.'] }, null, 2);
  writeFileSync(output, bytes, { flag: 'wx' });
  console.log(JSON.stringify({ output, sha256: sha(bytes), counts }));
} finally {
  await db.query('ROLLBACK').catch(() => {});
  await db.end();
}
