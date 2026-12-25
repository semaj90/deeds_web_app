import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  EG2_REPRESENTATION_ID_V1 as EG2, GATE_EVIDENCE_MAX_AGE_MS_V1, GATE_EVIDENCE_SCHEMAS_V1, SEMANTIC_OWNERS_V1,
  evaluateAceGroundingEvidenceV1, evaluateBitfrostEvidenceV1, evaluateLatentFamilyEvidenceV1,
  evaluateProjectionAlignmentEvidenceV1, evaluateSemanticOwnerEvidenceV1, gateEvidenceContentDigestV1, projectionKeyV1, sha256TextV1,
} from './projection-gate-evidence-v1.mjs';
import {
  LATENT_LEDGER_SQL_V1, applyProjectionGateEvidenceV1, loadGateContractOwnersV1, projectionPointMatchesV1,
  readGateEvidenceV1, semanticLedgerSqlV1, semanticSampleSqlV1,
} from './projection-gate-live-evidence-v1.mjs';
import { CANONICAL_PROJECTION_PREDICATES_V1, evaluateProjectionGatesV1, summarizeCanonicalProjectionAuditPredicatesV1 } from '../canonical-projection-admission-summary-v1.mjs';

// Every value below is a test fixture. None of it is evidence about the live system.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const owners = await loadGateContractOwnersV1(REPO_ROOT);
const feature = await import(pathToFileURL(resolve(REPO_ROOT, 'sveltekit-frontend/src/lib/server/atlas/features/candidate-feature-snapshot-v1.ts')).href);
const featureRow = await import(pathToFileURL(resolve(REPO_ROOT, 'sveltekit-frontend/src/lib/server/atlas/features/candidate-feature-row-v1.ts')).href);

const hex = (c) => c.repeat(64);
const sha = (c) => `sha256:${hex(c)}`;
const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const admission = { workspaceRevision: sha('1'), snapshotRevision: sha('2'), generatedAt: '2026-12-24T06:00:00.000Z' };
const seal = (evidence) => ({ ...evidence, contentDigest: gateEvidenceContentDigestV1(evidence) });
const base = (checkId, body) => seal({
  schema: GATE_EVIDENCE_SCHEMAS_V1[checkId], workspaceRevision: admission.workspaceRevision, snapshotRevision: admission.snapshotRevision,
  generatedAt: '2026-12-24T11:00:00.000Z', producerRevision: 'fixture-producer', ...body,
});
const candidates = [0, 1, 2].map((i) => ({ candidateOrdinal: i, packetKey: `packet:${i}`, canonicalId: `packet:${i}`, sourceRef: `src/f${i}.ts`, sourceRevision: sha(String(i + 3)) }));
const ordinalMap = { sealed: true, checksum: hex('a'), candidateSnapshotRevision: 'candidate:r1', candidates };
const packetsByKey = new Map(candidates.map((c) => [c.packetKey, { packet_key: c.packetKey, source_ref: c.sourceRef, canonical_source_ref: c.sourceRef, source_revision: c.sourceRevision }]));
const registry = { verificationStatus: 'SAMPLE_VERIFIED', artifactDigest: sha('b') };
const eg2Registry = { ...registry, upstreamRevision: 'model@r1' };

const semanticFixture = (representationId = EG2) => ({
  checkId: 'SEMANTIC_OWNER_PROVEN', evaluate: evaluateSemanticOwnerEvidenceV1, fallbackVerdict: 'PARTIAL_PROVEN', representationId,
  evidence: base('SEMANTIC_OWNER_PROVEN', {
    representationId, owner: SEMANTIC_OWNERS_V1[representationId], writer: { path: 'scripts/writer.mjs', sha256: sha('c') },
    modelRevision: 'model@r1', artifactDigest: sha('b'), rowCount: 3, qualifiedRowCount: 3, ledgerDigest: sha('d'),
  }),
  live: { rowCount: 3, qualifiedRowCount: 3, modelRevisions: ['model@r1'], ledgerDigest: sha('d'), registry: representationId === EG2 ? eg2Registry : registry, writerSha256: sha('c') },
});

const manifest = (representationId, dimensions, vectors) => ({
  schema: 'atlas.latent-source-manifest.v1', candidateSnapshotRevision: ordinalMap.candidateSnapshotRevision,
  candidateOrdinalMapChecksum: ordinalMap.checksum, candidateCount: 3,
  inputRepresentation: { representationId: 'semantic_768', representationRevision: 'r1', artifactRef: 'fixture', vectorsChecksum: hex('4'), ordinalAlignmentChecksum: hex('5') },
  latentFamily: { familyId: 'nested-semantic-autoencoder', familyRevision: 'v3', checkpointRevision: 'ckpt', modelChecksum: hex('b'), parametersDigest: 'p', transformPolicyRevision: 't' },
  output: {
    representationId, representationRevision: `${representationId}:r1`, dimensions,
    origin: dimensions === 256 ? { kind: 'LEARNED', coProducedWith: null } : {
      kind: 'DERIVED', parentRepresentationId: 'latent_256', parentRepresentationRevision: 'latent_256:r1',
      transform: 'NESTED_PREFIX_L2_RENORMALIZE', prefixDimensions: dimensions, parentVectorsChecksum: hex('6'),
    },
  },
  outputVectorsChecksum: hex(vectors), ordinalAlignmentChecksum: hex('5'), sourceManifestChecksum: hex('7'), canonicalAuthority: false,
});
const latentFixture = () => ({
  checkId: 'LATENT_FAMILY_PROVEN', evaluate: evaluateLatentFamilyEvidenceV1, fallbackVerdict: 'PARTIAL_PROVEN', representationId: null,
  evidence: base('LATENT_FAMILY_PROVEN', { manifests: [manifest('latent_256', 256, '6'), manifest('latent_128', 128, '8'), manifest('latent_64', 64, '9')], rowCount: 3, ledgerDigest: sha('d') }),
  live: { ordinalMap, registry: { latent_256: registry, latent_128: registry, latent_64: registry }, rowCount: 3, qualifiedRowCount: 3, checkpointRevisions: ['ckpt'], ledgerDigest: sha('d') },
});

const projection = {
  collection: 'c768', vectorName: 'content', dimensions: 768, representationRevision: 'rep:r1', projectionRevision: 'proj:r1',
  inputLedgerDigest: sha('d'), ordinalMapChecksum: ordinalMap.checksum, preparedCount: 3, readbackVerifiedCount: 3, readbackMismatchCount: 0,
};
const projectionFixture = () => ({
  checkId: 'PROJECTIONS_CHECKSUM_ALIGNED', evaluate: evaluateProjectionAlignmentEvidenceV1, fallbackVerdict: 'NOT_PROVEN', representationId: EG2,
  evidence: base('PROJECTIONS_CHECKSUM_ALIGNED', { representationId: EG2, projections: [projection] }),
  live: {
    ordinalMap, rowCount: 3, qualifiedRowCount: 3, ledgerDigest: sha('d'),
    mappings: [{ collection: 'c768', vectorName: 'content', dimensions: 768, isPrimary: true, workspaceRevision: admission.workspaceRevision }],
    collections: { [projectionKeyV1(projection)]: { totalCount: 3, admittedCount: 3, sample: ['a', 'b', 'c'].map((pointId) => ({ pointId, matched: true })) } },
  },
});

const section = (data, status = 'CURRENT', revision = 'rep:r1') => ({ status, revision, evidence_refs: [], data });
const packet = (i, over = {}) => owners.buildAcePacketV3({
  schema: 'atlas.ace-packet.v3',
  base: { packet_revision: 'pr1', envelope: { packet_key: `packet:${i}`, source_ref: `src/f${i}.ts`, canonical_source_ref: `src/f${i}.ts`, feature_id: null, source_revision: candidates[i].sourceRevision }, hypergraph: null, producer_revision: 'prod1' },
  identity: {
    packet_key: `packet:${i}`, source_ref: `src/f${i}.ts`, workspace_revision: admission.workspaceRevision, source_revision: candidates[i].sourceRevision,
    packet_revision: 'pr1', producer_revision: 'prod1', representation_id: EG2, representation_revision: 'rep:r1', feature_revision: 'feature:r1',
    graph_revision: 'graph:r1', symbol_version_id: null, tree_node_id: null, ...over.identity,
  },
  source: section({ language: 'typescript', source_digest: sha('a'), start_byte: null, end_byte: null, ast_state: 'NOT_MATERIALIZED' }, over.sourceStatus ?? 'CURRENT', candidates[i].sourceRevision),
  semantic: section({
    summary: section({ text: null, input_digest: null, model_revision: null }, 'PENDING', null),
    embedding: section({ model: 'm', dimension: 768, input_digest: sha('e'), embedding_digest: sha('f'), vector_ref: { kind: 'CANDIDATE_ORDINAL', value: String(i) } }),
    keywords: [], entities: [], concept_ids: [], domain_class: null,
  }),
  topology: section({ community_id: null, pagerank: null, som: null, kmeans_cluster: null, centroid_refs: [] }),
  residency: section({ tier: 'COLD', lod: 'SOURCE_SPAN', utility: null, prefetch_reasons: [], cache_identity_checksum: null }, 'PENDING', null),
  evidence: section({ refs: [`evidence:${i}`], contradictions: [], stale_refs: [] }),
});

const identityFor = (p) => ({
  cacheKind: 'ACE_PACKET', artifactKind: 'ace_packet_v3', workspaceRevision: p.identity.workspace_revision, sourceRevision: p.identity.source_revision,
  packetRevision: 'pr1', representationId: p.identity.representation_id, representationRevision: 'rep:r1', candidateSnapshotRevision: ordinalMap.candidateSnapshotRevision,
  ordinalMapChecksum: ordinalMap.checksum, graphRevision: 'graph:r1', featureRevision: 'feature:r1', producerRevision: 'prod1',
  normalizationPolicyRevision: 'norm:r1', artifactChecksum: p.integrity.packet_checksum,
});
// The existing writer fills an in-memory map, so the fixture is a real write and readback of the contract.
const memory = new Map();
const cachedPacket = packet(0);
const written = await owners.writeAcePacketV3ToBitfrostV1({ set: async (key, value) => { memory.set(key, value); } }, {
  packet: cachedPacket, cacheIdentity: identityFor(cachedPacket), embedAllowedPacketKeys: new Set(['packet:0']),
});
assert.equal(written.status, 'WRITTEN');
const bitfrostFixture = () => ({
  checkId: 'BITFROST_KEYS_DERIVABLE', evaluate: evaluateBitfrostEvidenceV1, fallbackVerdict: 'NOT_PROVEN', representationId: EG2, owners,
  evidence: base('BITFROST_KEYS_DERIVABLE', { representationId: EG2, entries: [{ packetKey: 'packet:0', identity: identityFor(cachedPacket), cacheKey: written.cacheKey, payloadSha256: sha256TextV1(memory.get(written.cacheKey)) }] }),
  live: { ordinalMap, packetsByKey, cache: { [written.cacheKey]: { raw: memory.get(written.cacheKey), ttlSeconds: 3000 } } },
});

const snapshotRows = candidates.map((c) => featureRow.CandidateFeatureRowV1Schema.parse({
  schema: 'atlas.candidate-feature-row.v1', candidateOrdinal: c.candidateOrdinal, canonicalId: c.packetKey, packetKey: c.packetKey, sourceRef: c.sourceRef,
  treeNodeId: null, symbolVersionId: null, workspaceRevision: admission.workspaceRevision, sourceRevision: c.sourceRevision, graphRevision: null,
  semanticRevision: null, featureRevision: 'feature:r1', representationBindings: [], laneMask: ['semantic'], evidenceRefs: [`evidence:${c.candidateOrdinal}`],
}));
const snapshotIdentity = { candidateSnapshotRevision: ordinalMap.candidateSnapshotRevision, ordinalMapChecksum: ordinalMap.checksum, workspaceRevision: admission.workspaceRevision, featureRevision: 'feature:r1', rows: snapshotRows };
const snapshot = {
  schema: 'atlas.candidate-feature-snapshot.v1', ...snapshotIdentity, rowCount: 3, snapshotChecksum: feature.candidateFeatureSnapshotChecksum(snapshotIdentity),
  identityAuthority: false, canonicalOwnerChanged: false, producerRevision: 'producer:r1',
};
// Built by the existing bridge. It has no query input, so the manifest is rebuilt with the query bound.
const acePackets = [packet(0), packet(1)];
const bridged = owners.bridgeAcePacketsToContextManifestV1({
  featureAdmission: {
    schema: 'atlas.current-candidate-feature-admission.v1', status: 'ADMITTED', candidateSnapshotRevision: snapshot.candidateSnapshotRevision,
    workspaceRevision: snapshot.workspaceRevision, featureRevision: 'feature:r1', ordinalMapChecksum: ordinalMap.checksum, sourceRevisionSetChecksum: hex('c'),
    candidateSetChecksum: hex('d'), rowCount: 3, snapshot, canonicalAuthority: false, writesPerformed: false, reason: null,
  },
  selectedOrdinals: [0, 1], packets: acePackets, requestId: 'req:1', tokenBudget: 512, retrievalPolicyRevision: 'policy:r1', acePlaybookRevision: 'playbook:r1',
});
const query = 'how is a session validated';
const contextManifest = owners.buildContextManifestV2({ ...bridged.admission.manifest.v1, query }, {
  ...bridged.admission.manifest.identityInput, queryChecksum: owners.canonicalSha256V1({ schema: 'atlas.context-manifest-query.v1', query }),
});
const aceBody = () => structuredClone({
  representationId: EG2, retrieval: { owner: 'SearchRuntime', requestId: 'req:1', query, candidateOrdinals: [0, 1, 2] },
  bridgeReceipt: { ...bridged.receipt, contextManifestIdentityChecksum: contextManifest.identityChecksum }, manifest: contextManifest,
  packets: acePackets.map((p, i) => ({ candidateOrdinal: i, packet: p })),
});
const aceFixture = () => ({
  checkId: 'ACE_EVIDENCE_GROUNDED', evaluate: evaluateAceGroundingEvidenceV1, fallbackVerdict: 'NOT_PROVEN', representationId: EG2, owners,
  evidence: base('ACE_EVIDENCE_GROUNDED', aceBody()), live: { ordinalMap, packetsByKey },
});
const fixtures = { semantic: semanticFixture, latent: () => ({ ...latentFixture(), owners }), projections: projectionFixture, bitfrost: bitfrostFixture, ace: aceFixture };

const run = ({ evaluate, checkId: _checkId, ...input }) => evaluate({ admission, now: NOW, ...input });
/** Change the receipt and reseal it, so the digest check cannot be what rejects it. */
const edit = (fixture, change) => {
  const evidence = structuredClone(fixture.evidence);
  delete evidence.contentDigest;
  change(evidence);
  return { ...fixture, evidence: seal(evidence) };
};
const editLive = (fixture, change) => ({ ...fixture, live: { ...fixture.live, ...change(fixture.live) } });
const refuses = async (fixture, reason) => {
  const result = await run(fixture);
  assert.equal(result.verdict, fixture.fallbackVerdict);
  assert.match(result.reason_code, reason instanceof RegExp ? reason : new RegExp(`^${reason}$`));
};

for (const [name, make] of Object.entries(fixtures)) {
  test(`${name}: complete matching evidence passes`, async () => {
    assert.deepEqual(await run(make()), { verdict: 'PASS', reason_code: null });
  });
  test(`${name}: envelope failures never pass`, async () => {
    const f = make();
    await refuses({ ...f, evidence: null }, 'EVIDENCE_MISSING');
    await refuses({ ...f, evidence: {} }, 'EVIDENCE_MALFORMED');
    await refuses(edit(f, (e) => { e.schema = 'other'; }), 'EVIDENCE_MALFORMED');
    await refuses(edit(f, (e) => { e.passed = true; }), 'EVIDENCE_MALFORMED');
    await refuses({ ...f, evidence: { ...f.evidence, producerRevision: 'edited' } }, 'EVIDENCE_DIGEST_MISMATCH');
    await refuses(edit(f, (e) => { e.workspaceRevision = sha('f'); }), 'EVIDENCE_WRONG_WORKSPACE_REVISION');
    await refuses(edit(f, (e) => { e.snapshotRevision = sha('f'); }), 'EVIDENCE_WRONG_SNAPSHOT_REVISION');
    await refuses(edit(f, (e) => { e.generatedAt = '2026-12-24T05:59:59.000Z'; }), 'EVIDENCE_PREDATES_ADMISSION');
    await refuses(edit(f, (e) => { e.generatedAt = '2026-12-24T13:00:00.000Z'; }), 'EVIDENCE_FROM_FUTURE');
    await refuses({ ...f, now: Date.parse(f.evidence.generatedAt) + GATE_EVIDENCE_MAX_AGE_MS_V1[f.checkId] + 1 }, 'EVIDENCE_EXPIRED');
    await refuses({ ...f, admission: null }, 'NO_VERIFIED_ADMISSION');
    if (f.representationId) await refuses({ ...f, representationId: 'semantic_768' }, 'EVIDENCE_WRONG_REPRESENTATION');
  });
  test(`${name}: a valid receipt without live values never passes`, async () => {
    assert.notEqual((await run({ ...make(), live: undefined })).verdict, 'PASS');
    assert.notEqual((await run({ ...make(), live: {} })).verdict, 'PASS');
  });
}

test('semantic owner: each live or receipt disagreement is refused', async () => {
  const f = semanticFixture();
  await refuses(edit(f, (e) => { e.owner = SEMANTIC_OWNERS_V1.semantic_768; }), 'SEMANTIC_OWNER_MISMATCH');
  await refuses(editLive(f, () => ({ rowCount: 0, qualifiedRowCount: 0 })), 'LIVE_COHORT_EMPTY');
  await refuses(editLive(f, () => ({ qualifiedRowCount: 2 })), 'LIVE_ROWS_UNQUALIFIED');
  await refuses(edit(f, (e) => { e.rowCount = 4; e.qualifiedRowCount = 4; }), 'ROW_COUNT_MISMATCH');
  await refuses(editLive(f, () => ({ modelRevisions: ['model@r1', 'model@r2'] })), 'MODEL_REVISION_MISMATCH');
  await refuses(editLive(f, () => ({ registry: { ...registry, verificationStatus: 'UNVERIFIED' } })), 'REPRESENTATION_REGISTRY_UNVERIFIED');
  await refuses(editLive(f, () => ({ registry: { ...registry, artifactDigest: 'unknown' } })), 'REPRESENTATION_REGISTRY_UNVERIFIED');
  for (const upstreamRevision of [undefined, null, '', 'model@r2']) {
    await refuses(editLive(f, () => ({ registry: { ...registry, upstreamRevision } })), 'REGISTRY_MODEL_REVISION_MISMATCH');
  }
  await refuses(editLive(f, () => ({ writerSha256: null })), 'WRITER_FILE_MISMATCH');
  await refuses(editLive(f, () => ({ ledgerDigest: sha('0') })), 'LEDGER_DIGEST_MISMATCH');
  assert.equal((await run(semanticFixture('semantic_768'))).verdict, 'PASS');
});

test('latent family: each manifest or live disagreement is refused', async () => {
  const f = fixtures.latent();
  await refuses(edit(f, (e) => { e.manifests.pop(); }), 'LATENT_FAMILY_INCOMPLETE');
  await refuses(edit(f, (e) => { e.manifests[1].output.dimensions = 64; }), /^EVIDENCE_VERIFIER_REJECTED:/);
  await refuses(edit(f, (e) => { e.manifests[1].candidateOrdinalMapChecksum = hex('0'); }), 'ORDINAL_MAP_MISMATCH');
  await refuses(edit(f, (e) => { e.manifests[1].inputRepresentation.vectorsChecksum = hex('0'); }), 'LATENT_MANIFESTS_DISAGREE');
  await refuses(edit(f, (e) => { e.manifests[1].output.origin.parentVectorsChecksum = hex('0'); }), 'LATENT_PARENT_MISMATCH');
  await refuses(editLive(f, (l) => ({ registry: { ...l.registry, latent_64: undefined } })), 'REPRESENTATION_REGISTRY_UNVERIFIED');
  await refuses(editLive(f, () => ({ ordinalMap: { ...ordinalMap, sealed: false } })), 'ORDINAL_MAP_NOT_SEALED');
  await refuses(editLive(f, () => ({ rowCount: 0 })), 'LIVE_COHORT_EMPTY');
  await refuses(editLive(f, () => ({ qualifiedRowCount: 1 })), 'LIVE_ROWS_UNQUALIFIED');
  await refuses(editLive(f, () => ({ checkpointRevisions: ['other'] })), 'CHECKPOINT_REVISION_MISMATCH');
  await refuses(edit(f, (e) => { e.rowCount = 9; }), 'ROW_COUNT_MISMATCH');
  await refuses(editLive(f, () => ({ ledgerDigest: sha('0') })), 'LEDGER_DIGEST_MISMATCH');
});

test('projections: each count, checksum, mapping or sample disagreement is refused', async () => {
  const f = projectionFixture();
  const set = (key, value) => edit(f, (e) => { e.projections[0][key] = value; });
  const observed = (change) => editLive(f, (l) => ({ collections: { [projectionKeyV1(projection)]: { ...l.collections[projectionKeyV1(projection)], ...change } } }));
  await refuses(editLive(f, () => ({ mappings: [] })), 'NO_PRIMARY_PROJECTION_MAPPING');
  await refuses(edit(f, (e) => { e.projections.push(e.projections[0]); }), 'DUPLICATE_PROJECTION');
  await refuses(edit(f, (e) => { e.projections = []; }), 'PROJECTION_NOT_COVERED');
  await refuses(edit(f, (e) => { e.projections.push({ ...projection, collection: 'unmapped' }); }), 'PROJECTION_NOT_MAPPED');
  await refuses(editLive(f, (l) => ({ mappings: [{ ...l.mappings[0], workspaceRevision: sha('0') }] })), 'PROJECTION_MAPPING_WRONG_WORKSPACE_REVISION');
  await refuses(set('inputLedgerDigest', sha('0')), 'INPUT_LEDGER_MISMATCH');
  await refuses(set('ordinalMapChecksum', hex('0')), 'ORDINAL_MAP_MISMATCH');
  await refuses(set('readbackMismatchCount', 1), 'READBACK_INCOMPLETE');
  await refuses(set('readbackVerifiedCount', 2), 'READBACK_INCOMPLETE');
  await refuses(editLive(f, () => ({ ordinalMap: { ...ordinalMap, sealed: false } })), 'ORDINAL_MAP_NOT_SEALED');
  await refuses(editLive(f, () => ({ qualifiedRowCount: 2 })), 'LIVE_ROWS_UNQUALIFIED');
  await refuses(editLive(f, () => ({ collections: {} })), 'LIVE_PROJECTION_UNREADABLE');
  await refuses(observed({ totalCount: 4 }), 'LIVE_POINT_COUNT_MISMATCH');
  await refuses(observed({ sample: [] }), 'LIVE_POINT_SAMPLE_MISMATCH');
  await refuses(observed({ sample: ['a', 'b', 'c'].map((pointId) => ({ pointId, matched: pointId !== 'b' })) }), 'LIVE_POINT_SAMPLE_MISMATCH');
});

test('bitfrost: each key, identity, cohort or readback disagreement is refused', async () => {
  const f = bitfrostFixture();
  const key = written.cacheKey;
  const raw = memory.get(key);
  const reKeyed = (change) => edit(f, (e) => { Object.assign(e.entries[0].identity, change); e.entries[0].cacheKey = owners.buildAceBitfrostCacheKeyV1(e.entries[0].identity); });
  await refuses(edit(f, (e) => { e.entries = []; }), 'NO_CACHE_ENTRIES');
  await refuses(edit(f, (e) => { e.entries.push(e.entries[0]); }), 'DUPLICATE_CACHE_ENTRY');
  await refuses(edit(f, (e) => { e.entries[0].cacheKey = 'atlas:bitfrost:v1:other'; }), 'CACHE_KEY_NOT_DERIVABLE');
  await refuses(reKeyed({ workspaceRevision: sha('0') }), 'CACHE_IDENTITY_MISMATCH');
  await refuses(reKeyed({ representationId: 'semantic_768' }), 'CACHE_IDENTITY_MISMATCH');
  await refuses(reKeyed({ ordinalMapChecksum: hex('0') }), 'ORDINAL_MAP_MISMATCH');
  await refuses(editLive(f, () => ({ packetsByKey: new Map() })), 'PACKET_NOT_ADMITTED');
  await refuses(editLive(f, () => ({ cache: {} })), 'CACHE_KEY_NOT_LIVE');
  await refuses(editLive(f, () => ({ cache: { [key]: { raw: null, ttlSeconds: -2 } } })), 'CACHE_KEY_NOT_LIVE');
  await refuses(editLive(f, () => ({ cache: { [key]: { raw, ttlSeconds: -1 } } })), 'CACHE_TTL_UNBOUNDED');
  await refuses(editLive(f, () => ({ cache: { [key]: { raw: `${raw} `, ttlSeconds: 10 } } })), 'CACHE_PAYLOAD_MISMATCH');
  // The recorded hash matches the stored bytes, but the existing reader rejects the packet itself.
  const tampered = raw.replace('"HINT"', '"CURRENT"').replace('evidence:0', 'evidence:9');
  const consistent = editLive(edit(f, (e) => { e.entries[0].payloadSha256 = sha256TextV1(tampered); }), () => ({ cache: { [key]: { raw: tampered, ttlSeconds: 10 } } }));
  await refuses(consistent, /^CACHE_READBACK_REFUSED:/);
});

test('ace: each selection, packet, manifest or retrieval disagreement is refused', async () => {
  const f = aceFixture();
  await refuses(edit(f, (e) => { e.packets = []; }), 'NO_SELECTED_PACKETS');
  await refuses(edit(f, (e) => { e.packets.reverse(); }), 'SELECTED_ORDINALS_INVALID');
  await refuses(edit(f, (e) => { e.packets.pop(); }), 'BRIDGE_SELECTION_MISMATCH');
  await refuses(edit(f, (e) => { e.retrieval.candidateOrdinals = [0]; }), 'SELECTION_NOT_RETRIEVED');
  await refuses(edit(f, (e) => { e.retrieval.candidateOrdinals = [0, 1, 99]; }), 'SELECTION_NOT_RETRIEVED');
  await refuses(edit(f, (e) => { e.packets[0].packet.evidence.data.refs = ['forged']; }), /^EVIDENCE_VERIFIER_REJECTED:/);
  await refuses(edit(f, (e) => { e.packets[0].packet = packet(0, { sourceStatus: 'STALE' }); }), 'PACKET_SOURCE_NOT_CURRENT');
  await refuses(edit(f, (e) => { e.packets[0].packet = packet(0, { identity: { representation_id: 'semantic_768' } }); }), 'PACKET_REPRESENTATION_NOT_CURRENT');
  await refuses(edit(f, (e) => { e.packets[0].packet = packet(0, { identity: { producer_revision: 'other' } }); }), 'PACKET_SET_CHECKSUM_MISMATCH');
  await refuses(edit(f, (e) => { e.bridgeReceipt.evidenceBindings[0].evidenceRefs = []; }), 'EVIDENCE_REFS_EMPTY');
  await refuses(edit(f, (e) => { e.bridgeReceipt.evidenceBindings[0].sourceRef = 'other.ts'; }), 'EVIDENCE_BINDING_MISMATCH');
  await refuses(edit(f, (e) => { e.bridgeReceipt.evidenceBindings[0].evidenceRefs = ['evidence:other']; }), 'CONTEXT_MANIFEST_EVIDENCE_MISMATCH');
  await refuses(edit(f, (e) => { e.bridgeReceipt.selectedPacketSetChecksum = hex('0'); }), 'PACKET_SET_CHECKSUM_MISMATCH');
  await refuses(edit(f, (e) => { e.bridgeReceipt.graphRevision = null; }), 'BRIDGE_REVISION_MISMATCH');
  await refuses(edit(f, (e) => { e.bridgeReceipt.ordinalMapChecksum = hex('0'); }), 'ORDINAL_MAP_MISMATCH');
  await refuses(edit(f, (e) => { e.manifest.identityChecksum = hex('0'); }), 'CONTEXT_MANIFEST_IDENTITY_MISMATCH');
  await refuses(edit(f, (e) => { e.retrieval.requestId = 'req:2'; }), 'RETRIEVAL_REQUEST_MISMATCH');
  await refuses(edit(f, (e) => { e.retrieval.query = 'another query'; }), 'RETRIEVAL_REQUEST_MISMATCH');
  await refuses(editLive(f, () => ({ packetsByKey: new Map() })), 'PACKET_NOT_ADMITTED');
  await refuses(editLive(f, () => ({ ordinalMap: { ...ordinalMap, sealed: false } })), 'ORDINAL_MAP_NOT_SEALED');
});

test('a fallback verdict of PASS or none can never leak through a failure', () => {
  const f = semanticFixture();
  assert.equal(run({ ...f, evidence: null, fallbackVerdict: 'PASS' }).verdict, 'NOT_PROVEN');
  assert.equal(run({ ...f, evidence: null, fallbackVerdict: undefined }).verdict, 'NOT_PROVEN');
});

test('the live SQL is read-only under the audit keyword guard', () => {
  const guard = /\b(UPDATE|INSERT|DELETE|CREATE|ALTER|DROP|TRUNCATE|REFRESH|MERGE|CALL)\b/i;
  for (const sql of [...Object.keys(SEMANTIC_OWNERS_V1).flatMap((id) => [semanticLedgerSqlV1(id), semanticSampleSqlV1(id)]), LATENT_LEDGER_SQL_V1]) {
    assert.doesNotMatch(sql, guard);
    assert.match(sql, /workspace_revision = \$1/);
  }
});

test('a point matches only its own PostgreSQL row', () => {
  const row = { row_id: 'id', point_id: 'id', chunk_id: 'k', source_ref: 'a.ts', source_revision: sha('3'), content_hash: 'h', model_revision: 'm', input_digest: 'i', input_truncated: false };
  const args = {
    representationId: 'semantic_768', projection, workspaceRevision: admission.workspaceRevision, row,
    point: { id: 'id', payload: { source_ref: 'a.ts', source_revision: sha('3'), content_hash: 'h', workspace_revision: admission.workspaceRevision, representation_id: 'semantic_768', representation_revision: 'rep:r1' } },
  };
  assert.equal(projectionPointMatchesV1(args), true);
  for (const field of Object.keys(args.point.payload)) {
    assert.equal(projectionPointMatchesV1({ ...args, point: { id: 'id', payload: { ...args.point.payload, [field]: 'x' } } }), false, field);
  }
  assert.equal(projectionPointMatchesV1({ ...args, point: undefined }), false);
  const uuid = '01234567-89ab-cdef-0123-456789abcdef';
  const eg2 = {
    ...args, representationId: EG2, row: { ...row, row_id: uuid, point_id: uuid },
    binding: { canonical_source_ref: 'a.ts', workspace_revision: admission.workspaceRevision, source_revision: sha('3'), binding_checksum: 'b', content_digest: hex('3') },
    point: { id: uuid, payload: { ...args.point.payload, pg_id: uuid, chunk_id: 'k', input_sha256: 'i', model_revision: 'm', representation_id: EG2, projection_revision: 'proj:r1', projection_input_owner: 'public.codebase_chunk_eg2_embeddings.embedding_fp32', projection_input_precision: 'FP32' } },
  };
  assert.equal(projectionPointMatchesV1(eg2), true);
  assert.equal(projectionPointMatchesV1({ ...eg2, binding: undefined }), false);
});

// ── Orchestration, as the audit calls it ──
const currentPredicates = () => ({
  SEMANTIC_OWNER_PROVEN: { verdict: 'PARTIAL_PROVEN', by_representation: Object.fromEntries(Object.entries(SEMANTIC_OWNERS_V1).map(([id, owner]) => [id, { owner, verdict: 'PARTIAL_PROVEN' }])) },
  LATENT_FAMILY_PROVEN: { verdict: 'PARTIAL_PROVEN' }, PROJECTIONS_CHECKSUM_ALIGNED: { verdict: 'NOT_PROVEN' },
  BITFROST_KEYS_DERIVABLE: { verdict: 'BLOCKED', error: 'down' }, ACE_EVIDENCE_GROUNDED: { verdict: 'NOT_PROVEN' },
});
const orchestrate = (evidenceDir, over = {}) => applyProjectionGateEvidenceV1({
  repoRoot: REPO_ROOT, predicates: currentPredicates(), admission, ordinalMap, packetsByKey, now: NOW, evidenceDir,
  q: () => assert.fail('no SQL expected'), createRedis: () => assert.fail('no cache read expected'),
  fetchImpl: () => assert.fail('no Qdrant read expected'), loadOwners: () => assert.fail('no owner load expected'), ...over,
});
const scratch = () => mkdtempSync(join(tmpdir(), 'gate-evidence-'));

test('without receipts every verdict is unchanged and no live read happens', async () => {
  const before = currentPredicates();
  for (const dir of [scratch(), join(tmpdir(), 'gate-evidence-absent-directory')]) {
    const after = await orchestrate(dir);
    for (const [id, predicate] of Object.entries(before)) assert.equal(after[id].verdict, predicate.verdict, id);
    assert.equal(after.SEMANTIC_OWNER_PROVEN.by_representation[EG2].reason_code, 'EVIDENCE_MISSING');
    assert.equal(after.BITFROST_KEYS_DERIVABLE.by_representation[EG2].verdict, 'BLOCKED');
  }
});

test('invalid receipts and failed live reads keep the lower verdict', async () => {
  const dir = scratch();
  writeFileSync(join(dir, `ACE_EVIDENCE_GROUNDED.${EG2}.json`), '{not json');
  writeFileSync(join(dir, `SEMANTIC_OWNER_PROVEN.${EG2}.json`), JSON.stringify(semanticFixture().evidence));
  assert.deepEqual(readGateEvidenceV1(dir, 'ACE_EVIDENCE_GROUNDED', EG2), {});
  mkdirSync(join(dir, 'LATENT_FAMILY_PROVEN.json'));
  const after = await orchestrate(dir, { q: async () => { throw new Error('connection lost'); } });
  assert.equal(after.ACE_EVIDENCE_GROUNDED.by_representation[EG2].reason_code, 'EVIDENCE_MALFORMED');
  assert.equal(after.LATENT_FAMILY_PROVEN.evidence.reason_code, 'EVIDENCE_MALFORMED');
  assert.equal(after.SEMANTIC_OWNER_PROVEN.by_representation[EG2].verdict, 'PARTIAL_PROVEN');
  assert.match(after.SEMANTIC_OWNER_PROVEN.by_representation[EG2].reason_code, /^LIVE_EVIDENCE_UNAVAILABLE:/);
});

test('one proven representation does not raise the overall check or another representation', async () => {
  const dir = scratch();
  const evidence = structuredClone(semanticFixture().evidence);
  delete evidence.contentDigest;
  const { readFileSync } = await import('node:fs');
  evidence.writer = { path: 'scripts/atlas/lib/stable-json.mjs', sha256: sha256TextV1(readFileSync(resolve(REPO_ROOT, 'scripts/atlas/lib/stable-json.mjs'))) };
  writeFileSync(join(dir, `SEMANTIC_OWNER_PROVEN.${EG2}.json`), JSON.stringify(seal(evidence)));
  writeFileSync(join(dir, `ACE_EVIDENCE_GROUNDED.${EG2}.json`), JSON.stringify(aceFixture().evidence));
  const after = await orchestrate(dir, {
    loadOwners: async () => owners,
    q: async (sql) => (sql.includes('atlas_representations')
      ? { rows: [{ representation_id: EG2, verification_status: 'SAMPLE_VERIFIED', artifact_digest: sha('b'), upstream_revision: 'model@r1' }] }
      : { rows: [{ row_count: 3, qualified_row_count: 3, model_revisions: ['model@r1'], ledger_digest: sha('d'), cohort_chunk_count: 5 }] }),
  });
  for (const id of ['SEMANTIC_OWNER_PROVEN', 'ACE_EVIDENCE_GROUNDED']) {
    assert.equal(after[id].by_representation[EG2].verdict, 'PASS', id);
    assert.notEqual(after[id].by_representation.semantic_768.verdict, 'PASS', id);
    assert.notEqual(after[id].verdict, 'PASS', id);
  }
  assert.equal(after.SEMANTIC_OWNER_PROVEN.by_representation[EG2].cohort_chunk_count, 5);

  const all = { ...Object.fromEntries(CANONICAL_PROJECTION_PREDICATES_V1.map((id) => [id, { verdict: 'PASS' }])), ...after };
  assert.equal(summarizeCanonicalProjectionAuditPredicatesV1(all).verdict, 'NOT_SAFE_TO_PROJECT');
  assert.equal(evaluateProjectionGatesV1(all, { representationId: EG2, lanes: [EG2] }).mayProjectUnpromoted, true);
  assert.deepEqual(evaluateProjectionGatesV1(all, { representationId: EG2, lanes: [EG2] }).promotion.blocking.map((b) => b.gateId), ['PROJECTIONS_CHECKSUM_ALIGNED', 'BITFROST_KEYS_DERIVABLE']);
  assert.equal(evaluateProjectionGatesV1(all, { representationId: 'semantic_768', lanes: ['semantic_768'] }).mayProjectUnpromoted, false);
  assert.ok(evaluateProjectionGatesV1(all, { representationId: 'semantic_768', lanes: ['semantic_768'] }).promotion.blocking.some((b) => b.gateId === 'ACE_EVIDENCE_GROUNDED'));
});
