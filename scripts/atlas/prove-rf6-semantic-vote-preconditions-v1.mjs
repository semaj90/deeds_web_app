import { createHash } from 'node:crypto';
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { summarizeRf6PreconditionsV1 } from './lib/rf6-preconditions-status-v1.mjs';

const root = resolve(import.meta.dirname, '..', '..');
const relativePaths = {
  turbovecAdapter: 'sveltekit-frontend/src/lib/server/retrieval/turbovec-prefilter.ts',
  turbovecSidecar: 'sveltekit-frontend/scripts/turbovec-sidecar.py',
  turbovecGrpcProto: 'proto/active/turbovec.proto',
  turbovecGrpcLegacyProto: 'proto/active/turbovec_cuda.proto',
  turbovecGrpcBridge: 'scripts/sidecars/turbovec-grpc-bridge.mjs',
  turbovecGrpcClient: 'sveltekit-frontend/src/lib/server/grpc/turbovec-cuda-client.ts',
  turbovecProofLoader: 'scripts/atlas/prove-turbovec-ann-grpc.mjs',
  rrfIntegration: 'sveltekit-frontend/src/lib/server/retrieval/rrf-integration.ts',
  searchRuntime: 'sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts',
  canonicalResolver: 'sveltekit-frontend/src/lib/server/retrieval/identity-resolution.ts',
};

const read = (relativePath) => {
  const path = resolve(root, relativePath);
  if (!existsSync(path)) throw new Error(`MISSING_SOURCE:${relativePath}`);
  const bytes = readFileSync(path);
  return {
    path: relativePath,
    checksum: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
    text: bytes.toString('utf8'),
  };
};

const source = Object.fromEntries(Object.entries(relativePaths).map(([name, path]) => [name, read(path)]));
const has = (name, pattern) => pattern.test(source[name].text);
const checks = {
  turbovecResultShapeExists: has('turbovecAdapter', /export interface TurboVecSearchResult/),
  turbovecIdentityTypePresent: has('turbovecAdapter', /identity\?: TurboVecCandidateIdentity/),
  turbovecHttpResponseCarriesIdentity: has('turbovecSidecar', /candidate\["identity"\]\s*=\s*identity/) && has('turbovecSidecar', /"candidates":\s*result_candidates/),
  turbovecHttpLoaderCarriesIdentity: has('turbovecProofLoader', /identity: \{/),
  turbovecSourceRef: has('turbovecGrpcClient', /sourceRef\?: string \| null/),
  turbovecPacketIdentity: has('turbovecGrpcClient', /packetKey\?: string \| null|symbolVersionId\?: string \| null/),
  turbovecRevision: has('turbovecGrpcClient', /sourceRevision\?: string \| null/) && has('turbovecGrpcClient', /workspaceRevision\?: string \| null/),
  turbovecGrpcCanonicalClient: has('turbovecGrpcClient', /proto\/active\/turbovec\.proto/) && has('turbovecGrpcClient', /TurboVecService/),
  turbovecGrpcCandidateEnvelope: has('turbovecGrpcProto', /CandidateIdentity identity/) && has('turbovecGrpcProto', /source_ref/) && has('turbovecGrpcProto', /workspace_revision/),
  turbovecGrpcBridgeEnvelope: has('turbovecGrpcBridge', /annSvcDef/) && has('turbovecGrpcBridge', /rawIdentity/) && has('turbovecGrpcBridge', /server\.addService\(annSvcDef/),
  turbovecGrpcLegacyCompatibility: has('turbovecGrpcLegacyProto', /TurboVecCudaService/) && has('turbovecGrpcBridge', /legacySvcDef/),
  rrfIntegrationNormalizesHits: has('rrfIntegration', /\.map\(normalizeCanonicalIdentity\)/),
  rrfIntegrationUsesExecutorNames: has('rrfIntegration', /source: 'qdrant_vector'/) && has('rrfIntegration', /source: 'turbovec_ann'/),
  canonicalResolverSupportsRevisionFields: has('canonicalResolver', /symbolVersionId|sourceRef|contentHash/),
  searchRuntimeLogicalLane: has('searchRuntime', /function getFusionLogicalLane/) && has('searchRuntime', /return 'dense'/),
};

const missingIdentity = [
  ...(checks.turbovecSourceRef ? [] : ['turbovecSourceRef']),
  ...(checks.turbovecPacketIdentity ? [] : ['turbovecPacketIdentity']),
  ...(checks.turbovecRevision ? [] : ['turbovecRevision']),
  ...(checks.turbovecGrpcCanonicalClient ? [] : ['turbovecGrpcCanonicalClient']),
  ...(checks.turbovecGrpcCandidateEnvelope ? [] : ['turbovecGrpcCandidateEnvelope']),
  ...(checks.turbovecGrpcBridgeEnvelope ? [] : ['turbovecGrpcBridgeEnvelope']),
].filter((key) => !checks[key]);
const preconditionSummary = summarizeRf6PreconditionsV1(checks);
const status = preconditionSummary.status;

const report = {
  schema: 'atlas.rf6-semantic-vote-preconditions.v1',
  generatedAt: new Date().toISOString(),
  status,
  proofKind: 'READ_ONLY_CURRENT_SOURCE_TRACE',
  requiredEnvelope: [
    'symbolVersionId or packetKey or sourceRef/contentHash with explicit trust status',
    'sourceRevision',
    'workspaceRevision',
    'logicalLane',
    'executor identity as provenance',
  ],
  missingIdentity,
  failedChecks: preconditionSummary.failedChecks,
  checks,
  finding: preconditionSummary.ready
    ? 'TurboVec HTTP and canonical split gRPC executors both carry a revision-qualified identity envelope; the deprecated combined service remains compatibility-only.'
    : `One or more source assertions are incomplete: ${preconditionSummary.failedChecks.join(', ')}. Runtime one-vote semantics remain unproven.`,
  safePolicy: 'Do not merge by fuzzy id, cluster, rank, or timestamp; do not silently promote fallback ids to canonical identity.',
  source,
  effects: {
    sourceInspectionReadOnly: true,
    canonicalWrites: false,
    datastoreWrites: 0,
    cacheWrites: 0,
    modelCalls: 0,
    runtimeFilesModified: false,
  },
  nextGate: preconditionSummary.ready ? 'RF6-SEMANTIC-VOTE-01' : 'TURBOVEC-CANONICAL-ENVELOPE-01',
};

const outputFlag = process.argv.indexOf('--output');
const outputPath = outputFlag >= 0 && process.argv[outputFlag + 1]
  ? process.argv[outputFlag + 1]
  : 'docs/reports/rf6-semantic-vote-preconditions-v1.json';
const reportPath = resolve(root, outputPath);
mkdirSync(dirname(reportPath), { recursive: true });
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(`${status} failed=${preconditionSummary.failedChecks.join(',') || 'none'} report=${reportPath}`);
if (!preconditionSummary.ready) process.exitCode = 2;
