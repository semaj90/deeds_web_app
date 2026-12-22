import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { admitCurrentGraphFeatureSnapshotV1 } from '../../sveltekit-frontend/src/lib/server/atlas/graph/graph-feature-snapshot-contract-v1.js';

const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const bytes = readFileSync('.tmp/review/wave35-hyperedge-cohort-v1.json');
const { sha256, ...body } = JSON.parse(bytes.toString('utf8'));
if (sha(JSON.stringify(body)) !== sha256 || body.truncated) throw Error('HYPEREDGE_RECEIPT_INVALID');
const membershipBytes = readFileSync('.tmp/review/wave35-frozen-packet-membership-v1.json');
if (sha(membershipBytes) !== body.cohortSha256) throw Error('MEMBERSHIP_CHANGED');
const cohort = JSON.parse(membershipBytes.toString('utf8'));
const replayBytes = readFileSync('.tmp/review/lineage-query-replay-v10.json');
const replay = JSON.parse(replayBytes.toString('utf8').replace(/^\uFEFF/, ''));
const sourceRows = new Map<string, any>(replay.corpusManifest.map((r: any) => [r.rowId, r]));
const members = new Map<string, any>();
for (const c of cohort.results) for (const key of c.qualifiedPacketKeys) {
  if (members.has(key)) throw Error('AMBIGUOUS_PACKET');
  members.set(key, c);
}
const grouped = new Map<string, any[]>();
for (const row of body.rows) grouped.set(row.hyperedge_id, [...(grouped.get(row.hyperedge_id) ?? []), row]);
const observations = [...grouped].map(([id, rows]) => {
  const h = rows[0], member = members.get(h.packet_key);
  if (!member || rows.some(r => r.packet_key !== h.packet_key || r.checksum !== h.checksum)) throw Error('EDGE_IDENTITY_MISMATCH');
  const ordinals = rows.map(r => r.ordinal).filter((x: unknown) => x !== null);
  const uniqueRoles = new Set(rows.map(r => r.member_role).filter(Boolean));
  const source = sourceRows.get(member.rowId);
  if (!source || source.canonicalId !== member.canonicalId) throw Error('SOURCE_IDENTITY_MISSING');
  const sourceMatches = h.source_revision === source.sourceRevision;
  const workspaceMatches = h.workspace_revision === source.workspaceRevision;
  return { hyperedgeId: id, packetKey: h.packet_key, relationType: h.relation_type,
    sourceMatches, workspaceMatches, lifecycle: h.lifecycle, graphRevision: h.graph_revision,
    roles: [...uniqueRoles].sort(), uniqueOrdinals: new Set(ordinals).size === ordinals.length,
    status: 'OBSERVED_ONLY', blockers: ['GRAPH_ADMISSION_RECEIPT_REQUIRED', 'SOURCE_EVIDENCE_REVIEW_REQUIRED'] };
});
// No sealed-current graph manifest was supplied. Exercise the existing refusal gate.
const admission = admitCurrentGraphFeatureSnapshotV1({ workspaceRevision: replay.corpusManifest[0]?.workspaceRevision ?? 'UNVERIFIED',
  graphRevision: body.graphRevisions[0] ?? 'UNVERIFIED', ordinalMapChecksum: 'UNVERIFIED',
  graphManifestStatus: 'UNAVAILABLE', expectedPacketKeys: body.packetKeys, rows: [] });
if (admission.status !== 'BLOCKED_CURRENT_GRAPH') throw Error('UNEXPECTED_GRAPH_ADMISSION');
const report = { schema: 'atlas.wave35.hyperedge-readback.v1', inputSha256: sha(bytes), sourceManifestSha256: sha(replayBytes),
  observedEdges: observations.length, sourceMatches: observations.filter(r => r.sourceMatches).length,
  workspaceMatches: observations.filter(r => r.workspaceMatches).length, admittedEdges: 0,
  matchingWorkspaceSnapshots: body.snapshots.length,
  admissionStatus: admission.status, refusalReason: admission.reason,
  expansion: { seeds: 100, fanout: 8, depth: 2, cap: 512, executed: false,
    reason: 'SEALED_CURRENT_GRAPH_AND_EDGE_ADMISSION_REQUIRED' }, observations,
  canonicalAuthority: false, productionAdmission: false, trainingEligible: false };
writeFileSync('.tmp/review/wave35-hyperedge-readback-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ observed: report.observedEdges, sourceMatches: report.sourceMatches,
  workspaceMatches: report.workspaceMatches, admission: report.admissionStatus }));
