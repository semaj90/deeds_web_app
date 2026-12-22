import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { buildObservationFeatureProjectionV1, ObservationFeatureProjectionV1Schema } from '../../sveltekit-frontend/src/lib/server/atlas/contracts/observation-feature-projection-v1.js';

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const bytes = readFileSync('.tmp/review/wave35-static-orf-proposals-v1.json');
const report = JSON.parse(bytes.toString('utf8'));
const membership = JSON.parse(readFileSync('.tmp/review/wave35-frozen-packet-membership-v1.json', 'utf8'));
const sources = JSON.parse(readFileSync('.tmp/review/wave35-source-bindings-v1.json', 'utf8'));
const registry = JSON.parse(readFileSync('docs/.okf/registries/orf-ast-feature-registry-proposal-v1.json', 'utf8'));
const manifest = JSON.parse(readFileSync('.tmp/review/lineage-query-replay-v10.json', 'utf8').replace(/^\uFEFF/, '')).corpusManifest;
const root = realpathSync('.');
if (report.proposals.length !== 64 || new Set(report.proposals.map((p: any) => p.canonicalId)).size !== 64
  || report.registryProposalChecksum !== registry.proposal_checksum) throw Error('PROPOSAL_SCOPE_MISMATCH');
for (const [i, p] of report.proposals.entries()) {
  const projection = ObservationFeatureProjectionV1Schema.parse(p.projection);
  if (p.canonicalId !== membership.results[i].canonicalId || p.canonicalId !== sources.results[i].canonicalId
    || projection.packetKey !== membership.results[i].qualifiedPacketKeys[0]
    || projection.sourceRevision !== sources.results[i].sourceRevision
    || p.sourceBindingChecksum !== sources.results[i].bindingChecksum
    || projection.registryRevision !== registry.registry.registry_revision
    || projection.sourceVersionReceiptId !== null || p.admission !== 'PROPOSAL_ONLY'
    || projection.ontologyClasses.length)
    throw Error('PROPOSAL_LINEAGE_MISMATCH');
  const rebuilt = buildObservationFeatureProjectionV1(projection);
  if (rebuilt.inputDigest !== projection.inputDigest) throw Error('PROJECTION_DIGEST_MISMATCH');
  const m = manifest[i], path = realpathSync(resolve(root, m.sourceRef)), rel = relative(root, path);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  const source = readFileSync(path);
  if ('sha256:' + sha(source) !== projection.sourceRevision
    || sha(source.subarray(m.byteStart, m.byteEnd)) !== m.contentSha256
    || p.workspaceRevision !== m.workspaceRevision
    || p.astEvidence.some((d: any) => d.byteStart < m.byteStart || d.byteEnd > m.byteEnd
      || d.byteEnd <= d.byteStart || sha(source.subarray(d.byteStart, d.byteEnd)) !== d.sha256))
    throw Error('SOURCE_OR_AST_READBACK_MISMATCH');
}
const receipt = { schema: 'atlas.wave35.static-orf-readback.v1', proposalSha256: sha(bytes),
  verifiedProjectionDigests: 64, approved: false, sourceVersionReceipts: 0,
  representationRevisionsPresent: report.proposals.filter((p: any) => p.projection.representationRevision).length,
  canonicalAuthority: false, productionAdmission: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-static-orf-readback-v1.json', JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(receipt));
