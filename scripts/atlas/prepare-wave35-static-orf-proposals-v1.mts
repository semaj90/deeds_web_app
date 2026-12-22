import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { proposeEg2RegistryRepresentationRevisionV1 } from './lib/eg2-turbo8-projection-input-contract-v1.mjs';
import { buildObservationFeatureProjectionV1 } from '../../sveltekit-frontend/src/lib/server/atlas/contracts/observation-feature-projection-v1.js';

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const read = (p: string) => JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const manifest = read('.tmp/review/lineage-query-replay-v10.json').corpusManifest;
const membership = read('.tmp/review/wave35-frozen-packet-membership-v1.json');
const sources = read('.tmp/review/wave35-source-bindings-v1.json');
const structural = readFileSync('.tmp/review/wave35-frozen-structural-features-v2.ndjson', 'utf8')
  .trim().split(/\r?\n/).map(line => JSON.parse(line));
const structuralById = new Map<string, any>(structural.map((r: any) => [r.canonicalId, r]));
const registry = read('docs/.okf/registries/orf-ast-feature-registry-proposal-v1.json');
if (manifest.length !== 64 || membership.results.length !== 64 || sources.results.length !== 64
  || registry.status !== 'PROPOSAL_ONLY_REQUIRES_REVIEW') throw Error('INPUT_SCOPE_INVALID');
const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await client.connect();
let rows;
let representation;
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query("SET LOCAL statement_timeout = '15s'");
  const representations = (await client.query(`SELECT * FROM public.atlas_representations
    WHERE representation_id='semantic_768_eg2_trt_rtx_v1'`)).rows;
  if (representations.length !== 1) throw Error('REPRESENTATION_REGISTRY_AMBIGUOUS');
  representation = representations[0];
  rows = (await client.query(`SELECT c.id::text,c.chunk_id,c.source_ref,c.source_revision,c.workspace_revision,
    c.representation_revision,c.content, e.representation_id,e.model_revision,e.input_sha256
    FROM public.codebase_chunk_index c JOIN public.codebase_chunk_eg2_embeddings e ON e.source_id=c.id
    WHERE c.id=ANY($1::uuid[]) AND e.representation_id='semantic_768_eg2_trt_rtx_v1'
      AND e.input_truncated IS FALSE AND e.embedding_fp32 IS NOT NULL LIMIT 65`,
    [manifest.map((m: any) => m.rowId)])).rows;
  await client.query('ROLLBACK');
} finally { await client.end(); }
if (rows.length !== 64 || new Set(rows.map((r: any) => r.id)).size !== 64) throw Error('AMBIGUOUS_EG2_ROWS');
const byId = new Map(rows.map((r: any) => [r.id, r]));
const proposals = manifest.map((m: any, i: number) => {
  const r: any = byId.get(m.rowId), link = membership.results[i], source = sources.results[i];
  if (!r || link.canonicalId !== m.canonicalId || link.status !== 'EXACT_MEMBERSHIP_CANDIDATE'
    || source.canonicalId !== m.canonicalId || source.status !== 'SOURCE_BYTES_AND_BINDING_MATCH'
    || r.chunk_id !== m.canonicalId || r.source_ref !== m.sourceRef || r.source_revision !== m.sourceRevision
    || r.workspace_revision !== m.workspaceRevision || sha(r.content) !== m.contentSha256)
    throw Error('PROPOSAL_IDENTITY_MISMATCH');
  const blockers = ['REGISTRY_APPROVAL_REQUIRED', 'SOURCE_BINDING_PRODUCER_TRUST_REVIEW_REQUIRED'];
  if (r.model_revision !== representation.upstream_revision) throw Error('MODEL_REGISTRY_MISMATCH');
  const representationRevision = proposeEg2RegistryRepresentationRevisionV1(representation);
  blockers.push('SOURCE_VERSION_RECEIPT_OR_TRUSTED_BINDING_REQUIRED');
  const ast: any = structuralById.get(m.canonicalId);
  if (!ast || ast.sourceRevision !== m.sourceRevision || ast.workspaceRevision !== m.workspaceRevision
    || ast.contentSha256 !== m.contentSha256) throw Error('AST_BINDING_MISMATCH');
  const kindsByNode: Record<string, string> = { function_declaration: 'FUNCTION_DECL',
    class_declaration: 'CLASS_DECL', interface_declaration: 'INTERFACE_DECL',
    type_alias_declaration: 'TYPE_ALIAS' };
  const declarations = ast.declarations.filter((d: any) => kindsByNode[d.nodeType]
    && d.byteStart >= m.byteStart && d.byteEnd <= m.byteEnd);
  const astObservationKinds = [...new Set<string>(declarations.map((d: any) => kindsByNode[d.nodeType]!))];
  const projection = buildObservationFeatureProjectionV1({
    packetKey: link.qualifiedPacketKeys[0], sourceRef: m.sourceRef, sourceRevision: m.sourceRevision,
    registryRevision: registry.registry.registry_revision, sourceVersionReceiptId: null,
    representationId: r.representation_id, representationRevision,
    treeNodeId: null, astObservationKinds,
    evidenceRefs: [`source-binding:${source.bindingChecksum}`, ...declarations.map((d: any) =>
      `ast-observation:${d.observationKey}:${d.sha256}`)],
    featureRevision: 'proposal:sha256:' + sha(JSON.stringify([m.canonicalId, m.workspaceRevision, registry.proposal_checksum])),
    producerRevision: 'atlas.wave35.static-orf-proposal.v1',
  });
  // Syntax observations remain proposals. No ontology claims or canonical symbol IDs are inferred.
  return { canonicalId: m.canonicalId, workspaceRevision: m.workspaceRevision, sourceBindingChecksum: source.bindingChecksum,
    modelRevision: r.model_revision, embeddingInputSha256: r.input_sha256, projection, blockers,
    representationRevisionStatus: 'REGISTRY_ROW_DIGEST_PROPOSAL_ONLY', astEvidence: declarations,
    sourceVersionReceiptId: null, admission: 'PROPOSAL_ONLY' };
});
const report = { schema: 'atlas.wave35.static-orf-proposals.v1', registryProposalChecksum: registry.proposal_checksum,
  proposals, count: proposals.length, canonicalAuthority: false, productionAdmission: false,
  trainingEligible: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-static-orf-proposals-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ count: proposals.length, missingRepresentation: proposals.filter((p: any) =>
  p.blockers.includes('REPRESENTATION_REVISION_MISSING')).length }));
