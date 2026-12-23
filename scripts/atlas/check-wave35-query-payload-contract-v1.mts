import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { materializeCandidateOrdinalMap } from '../../sveltekit-frontend/src/lib/server/atlas/features/canonical-candidate-v1.js';
import { ATLAS_RANK_FEATURE_NAMES_V1, atlasRankFeatureSchemaSha256V1 } from '../../sveltekit-frontend/src/lib/server/atlas/features/contextual-25-to-rank-13-v1.js';
import { buildQueryRankObservationPayloadsV1, bindQueryRankObservationToOrfV1 } from '../../sveltekit-frontend/src/lib/server/atlas/features/query-rank-observation-payload-v1.js';

const root = '.tmp/review/';
const bytes = (name: string) => readFileSync(root + name);
const read = (name: string) => JSON.parse(bytes(name).toString('utf8').replace(/^\uFEFF/, ''));
const sha = (b: string | Buffer) => 'sha256:' + createHash('sha256').update(b).digest('hex');
const proposal = read('wave35-query-feature-proposal-v2-source-bound.json');
const trace = read('wave35-feature-producer-trace-v2.json');
const statics = read('wave35-static-orf-proposals-v1.json');
const byId = new Map<string, any>(statics.proposals.map((p: any) => [p.canonicalId, p]));
const traces = new Map<string, any>(trace.rows.map((r: any) => [r.canonicalId, r]));
if (proposal.rows.length !== 64 || trace.rows.length !== 64 || byId.size !== 64 ||
    proposal.identity.featureSchemaSha256 !== atlasRankFeatureSchemaSha256V1()) throw Error('INPUT_SCOPE_MISMATCH');
const workspace = proposal.rows[0].workspaceRevision;
const snapshot = sha(JSON.stringify([sha(bytes('wave35-query-feature-proposal-v2-source-bound.json')),
  sha(bytes('wave35-feature-producer-trace-v2.json')), sha(bytes('wave35-static-orf-proposals-v1.json'))]));
const candidates = proposal.rows.map((r: any) => {
  const s = byId.get(r.canonicalId);
  if (!s || r.workspaceRevision !== workspace || s.workspaceRevision !== workspace ||
      s.projection.packetKey !== r.packetKey || s.projection.sourceRef !== r.sourceRef ||
      s.projection.sourceRevision !== r.sourceRevision || s.sourceVersionReceiptId !== null)
    throw Error('STATIC_PROPOSAL_IDENTITY_MISMATCH');
  return { canonicalId: r.canonicalId, packetKey: r.packetKey, sourceRef: r.sourceRef,
    treeNodeId: null, symbolVersionId: null, workspaceRevision: workspace, sourceRevision: r.sourceRevision,
    graphRevision: null, semanticRevision: s.projection.representationRevision,
    degradedIdentity: false, evidenceRefs: [r.inputDigest], representationBindings: [] };
});
// This map is diagnostic. Its ordering is produced by the existing owner and explicitly remapped.
const map = materializeCandidateOrdinalMap({ candidates, workspaceRevision: workspace,
  candidateSnapshotRevision: snapshot, producerRevision: 'atlas.wave35.diagnostic-contract-check.v1' });
const byCandidate = new Map<string, any>(proposal.rows.map((r: any) => [r.canonicalId, r]));
const rows = map.candidates.map(c => {
  const r = byCandidate.get(c.canonicalId), t = traces.get(c.canonicalId), s = byId.get(c.canonicalId);
  if (!r || !t || t.inputDigest !== r.inputDigest) throw Error('TRACE_IDENTITY_MISMATCH');
  return { candidateOrdinal: c.candidateOrdinal, canonicalId: c.canonicalId, sourceRevision: c.sourceRevision,
    workspaceRevision: workspace, representationId: s.projection.representationId,
    representationRevision: s.projection.representationRevision,
    observations: ATLAS_RANK_FEATURE_NAMES_V1.map((feature, i) => {
      const e = t.features[feature];
      // The diagnostic CPU vectors have no canonical document binding. Suppress dense values.
      const available = i >= 4 && e.available === true;
      return { feature, available, value: available ? r.observations[feature] : null,
        producerRevision: available ? 'sha256:' + sha(JSON.stringify(e.producerSourceHashes)).slice(7) : null,
        normalizationRevision: available ? e.normalizationRecipe : null,
        evidenceRefs: available ? ['sha256:' + e.receiptSha256] : [],
        refusalReason: available ? null : i < 4 ? 'CANONICAL_VECTOR_BINDING_UNVERIFIED' : 'NO_QUALIFIED_PRODUCER' };
    }) };
});
const input = { ordinalMap: map, ordinalEpoch: 'diagnostic:' + snapshot,
  querySha256: 'sha256:' + proposal.identity.querySha256,
  queryVectorSha256: proposal.identity.queryVectorSha256, queryModelRevision: proposal.identity.modelRevision,
  documentModelRevision: proposal.identity.modelRevision,
  featureSchemaSha256: proposal.identity.featureSchemaSha256, rows };
const result = buildQueryRankObservationPayloadsV1(input);
let refused = 0;
for (const payload of result.payloads) {
  try { bindQueryRankObservationToOrfV1(byId.get(payload.canonicalId).projection, workspace, payload); }
  catch (e) {
    if (!(e instanceof Error) || e.message !== 'QUERY_FEATURE_STATIC_PACKET_BINDING_MISMATCH') throw e;
    refused++;
  }
}
if (refused !== 64) throw Error('UNEXPECTED_STATIC_ADMISSION');
const payloadArtifact = { schema: 'atlas.wave35.diagnostic-query-payloads.v1', ordinalMap: map,
  payloads: result.payloads, persistenceAuthorized: false, canonicalAuthority: false };
const payloadBytes = Buffer.from(JSON.stringify(payloadArtifact, null, 2) + '\n');
writeFileSync(root + 'wave35-diagnostic-query-payloads-v1.json', payloadBytes, { flag: 'wx' });
const report = { schema: 'atlas.wave35.query-payload-contract-check.v2', status: 'EXPECTED_REFUSAL',
  rows: rows.length, payloadsBuilt: result.payloads.length, staticBindingsRefused: refused,
  payloadArtifactSha256: sha(payloadBytes),
  diagnosticOrdinalMapChecksum: map.ordinalMapChecksum, originalOrdinalChecksum: proposal.identity.ordinalChecksum,
  ordinalRemap: map.candidates.map(c => ({ diagnosticOrdinal: c.candidateOrdinal,
    originalOrdinal: byCandidate.get(c.canonicalId).ordinal, canonicalId: c.canonicalId })),
  denseFeaturesSuppressed: true, writesPerformed: false, productionAdmission: false };
writeFileSync(root + 'wave35-query-payload-contract-check-v2.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ rows: rows.length, staticBindingsRefused: refused }));
