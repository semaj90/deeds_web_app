/**
 * Evidence receipts and PASS rules for the five admission checks that had no path to PASS
 * (openspec/changes/parent-atlas-projection-admission-gate-split, tasks 2.2 and 2.3).
 *
 * Pure: no filesystem, database, network or clock access. The caller supplies the receipt, the live
 * values it measured itself, the existing contract owners, and `now`.
 *
 * Rules shared by every check:
 *  - A receipt never carries a verdict. Schemas are strict, so `passed: true` makes it malformed.
 *  - PASS is derived by comparing the receipt with values measured by the audit during this run.
 *  - Missing, malformed, stale, wrong-revision, wrong-representation or tampered evidence returns the
 *    verdict the audit already had (`fallbackVerdict`) plus one reason code.
 *  - `contentDigest` is recomputed. It detects edits and corruption. It is not a signature, so anyone
 *    able to write the file can reseal it. The live comparisons are what carry the proof.
 *
 * Freshness: bound to the admitted workspace AND snapshot revision, generated after that admission,
 * not in the future, and no older than GATE_EVIDENCE_MAX_AGE_MS_V1 for the check.
 *
 * Existing contracts reused (injected as `owners`, never copied): LatentSourceManifestV1,
 * AcePacketV3ContextManifestBridgeReceiptV1, ContextManifestV2, AcePacketV3, and the BitFrost V3 reader
 * with its cache-key builder.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { stableStringify as stableJson } from './stable-json.mjs';

export const EG2_REPRESENTATION_ID_V1 = 'semantic_768_eg2_trt_rtx_v1';
export const SEMANTIC_OWNERS_V1 = Object.freeze({
  semantic_768: 'codebase_chunk_index.content_embedding_768',
  [EG2_REPRESENTATION_ID_V1]: 'codebase_chunk_eg2_embeddings.embedding_fp32',
});
export const LATENT_REPRESENTATION_IDS_V1 = Object.freeze(['latent_256', 'latent_128', 'latent_64']);
export const VERIFIED_REGISTRY_STATUSES_V1 = Object.freeze(['STATIC_VERIFIED', 'SAMPLE_VERIFIED', 'PRODUCTION_VERIFIED']);
export const PROJECTION_SAMPLE_SIZE_V1 = 64;
export const BITFROST_MAX_TTL_SECONDS_V1 = 86_400; // same bound as writeAcePacketV3ToBitfrostV1

const DAY_MS = 86_400_000;
const CLOCK_SKEW_MS = 5 * 60_000;
export const GATE_EVIDENCE_MAX_AGE_MS_V1 = Object.freeze({
  SEMANTIC_OWNER_PROVEN: 7 * DAY_MS,
  LATENT_FAMILY_PROVEN: 7 * DAY_MS,
  PROJECTIONS_CHECKSUM_ALIGNED: 7 * DAY_MS,
  BITFROST_KEYS_DERIVABLE: DAY_MS, // a cache entry cannot outlive its TTL, so neither can its proof
  ACE_EVIDENCE_GROUNDED: 7 * DAY_MS,
});
export const GATE_EVIDENCE_SCHEMAS_V1 = Object.freeze({
  SEMANTIC_OWNER_PROVEN: 'atlas.semantic-owner-evidence.v1',
  LATENT_FAMILY_PROVEN: 'atlas.latent-family-evidence.v1',
  PROJECTIONS_CHECKSUM_ALIGNED: 'atlas.projection-alignment-evidence.v1',
  BITFROST_KEYS_DERIVABLE: 'atlas.bitfrost-write-readback-evidence.v1',
  ACE_EVIDENCE_GROUNDED: 'atlas.ace-grounding-evidence.v1',
});

const sha256 = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const text = z.string().min(1);
const count = z.number().int().nonnegative();
const ordinal = z.number().int().nonnegative();

const envelope = (checkId, body) => z.object({
  schema: z.literal(GATE_EVIDENCE_SCHEMAS_V1[checkId]),
  workspaceRevision: sha256,
  snapshotRevision: sha256,
  generatedAt: z.iso.datetime(),
  producerRevision: text,
  contentDigest: sha256,
  ...body,
}).strict();

const SCHEMAS = {
  SEMANTIC_OWNER_PROVEN: envelope('SEMANTIC_OWNER_PROVEN', {
    representationId: text,
    owner: text,
    writer: z.object({ path: text, sha256 }).strict(),
    modelRevision: text,
    artifactDigest: sha256,
    rowCount: count,
    qualifiedRowCount: count,
    ledgerDigest: sha256,
  }),
  LATENT_FAMILY_PROVEN: envelope('LATENT_FAMILY_PROVEN', {
    manifests: z.array(z.unknown()), // each parsed by the LatentSourceManifestV1 owner
    rowCount: count,
    ledgerDigest: sha256,
  }),
  PROJECTIONS_CHECKSUM_ALIGNED: envelope('PROJECTIONS_CHECKSUM_ALIGNED', {
    representationId: text,
    projections: z.array(z.object({
      collection: text,
      vectorName: text,
      dimensions: z.number().int().positive(),
      representationRevision: text,
      projectionRevision: text,
      inputLedgerDigest: sha256,
      ordinalMapChecksum: hex64,
      preparedCount: count,
      readbackVerifiedCount: count,
      readbackMismatchCount: count,
    }).strict()),
  }),
  BITFROST_KEYS_DERIVABLE: envelope('BITFROST_KEYS_DERIVABLE', {
    representationId: text,
    entries: z.array(z.object({
      packetKey: text,
      identity: z.record(z.string(), z.unknown()), // parsed by the AceBitfrostCacheIdentityV1 owner
      cacheKey: text,
      payloadSha256: sha256,
    }).strict()).max(1000),
  }),
  ACE_EVIDENCE_GROUNDED: envelope('ACE_EVIDENCE_GROUNDED', {
    representationId: text,
    retrieval: z.object({
      owner: z.literal('SearchRuntime'),
      requestId: text,
      query: text,
      candidateOrdinals: z.array(ordinal).min(1),
    }).strict(),
    bridgeReceipt: z.unknown(), // parsed by the bridge owner
    manifest: z.unknown(), // rebuilt by the ContextManifestV2 owner
    packets: z.array(z.object({ candidateOrdinal: ordinal, packet: z.unknown() }).strict()).max(1000),
  }),
};

export const sha256TextV1 = (value) => `sha256:${createHash('sha256').update(value).digest('hex')}`;

/** Digest over every field except contentDigest. Producers seal with it and the audit recomputes it. */
export function gateEvidenceContentDigestV1(evidence) {
  const { contentDigest: _ignored, ...body } = evidence;
  return sha256TextV1(stableJson(body));
}

/** Returns null when the envelope holds, otherwise one reason code. */
export function checkGateEvidenceEnvelopeV1({ checkId, evidence, representationId = null, admission, now }) {
  if (evidence === null || evidence === undefined) return 'EVIDENCE_MISSING';
  const parsed = SCHEMAS[checkId].safeParse(evidence);
  if (!parsed.success) return 'EVIDENCE_MALFORMED';
  if (gateEvidenceContentDigestV1(evidence) !== evidence.contentDigest) return 'EVIDENCE_DIGEST_MISMATCH';
  const admittedAt = Date.parse(admission?.generatedAt ?? '');
  if (!admission?.workspaceRevision || !admission.snapshotRevision || !Number.isFinite(admittedAt)) return 'NO_VERIFIED_ADMISSION';
  if (evidence.workspaceRevision !== admission.workspaceRevision) return 'EVIDENCE_WRONG_WORKSPACE_REVISION';
  if (evidence.snapshotRevision !== admission.snapshotRevision) return 'EVIDENCE_WRONG_SNAPSHOT_REVISION';
  if (representationId !== null && evidence.representationId !== representationId) return 'EVIDENCE_WRONG_REPRESENTATION';
  const generatedAt = Date.parse(evidence.generatedAt);
  if (generatedAt > now + CLOCK_SKEW_MS) return 'EVIDENCE_FROM_FUTURE';
  if (generatedAt < admittedAt) return 'EVIDENCE_PREDATES_ADMISSION';
  if (now - generatedAt > GATE_EVIDENCE_MAX_AGE_MS_V1[checkId]) return 'EVIDENCE_EXPIRED';
  return null;
}

const unique = (values) => new Set(values).size === values.length;
const bareHex = (value) => String(value ?? '').replace(/^sha256:/, '');
const registryVerified = (row) => VERIFIED_REGISTRY_STATUSES_V1.includes(row?.verificationStatus)
  && /^(?:sha256:)?[0-9a-f]{64}$/.test(row?.artifactDigest ?? '');

function decide(input, checkId, rule) {
  let reason;
  try {
    reason = checkGateEvidenceEnvelopeV1({ ...input, checkId }) ?? rule(input.evidence, input.live ?? {}, input.owners ?? {}, input);
  } catch (error) {
    reason = `EVIDENCE_VERIFIER_REJECTED:${String(error?.message ?? error).slice(0, 160)}`;
  }
  return reason === null
    ? { verdict: 'PASS', reason_code: null }
    : { verdict: input.fallbackVerdict === 'PASS' ? 'NOT_PROVEN' : input.fallbackVerdict ?? 'NOT_PROVEN', reason_code: reason };
}

/**
 * SEMANTIC_OWNER_PROVEN, per representation.
 * PASS: every vector row of the admitted cohort in this owner column is qualified, uses one model
 * revision whose registry artifact is verified, and the live row ledger (source, input digest and vector
 * digest per row) equals the ledger the writer sealed. For EG2 the registry's upstream_revision must also
 * equal the rows' model revision, because the two artifact digests name different things (one compiled
 * engine file, and the whole compile recipe) and cannot be compared directly.
 * Not proven: that no other process can write the column; that the writer really ran the named model;
 * coverage of cohort chunks that have no vector (reported, not gated). For semantic_768 the input digest
 * is the chunk's raw content, because that table stores no digest of the text sent to the model.
 */
export function evaluateSemanticOwnerEvidenceV1(input) {
  return decide(input, 'SEMANTIC_OWNER_PROVEN', (e, live, _owners, { representationId }) => {
    if (!Object.hasOwn(SEMANTIC_OWNERS_V1, representationId ?? '') || e.owner !== SEMANTIC_OWNERS_V1[representationId]) return 'SEMANTIC_OWNER_MISMATCH';
    if (!live.rowCount) return 'LIVE_COHORT_EMPTY';
    if (live.qualifiedRowCount !== live.rowCount) return 'LIVE_ROWS_UNQUALIFIED';
    if (e.rowCount !== live.rowCount || e.qualifiedRowCount !== live.qualifiedRowCount) return 'ROW_COUNT_MISMATCH';
    if (live.modelRevisions?.length !== 1 || live.modelRevisions[0] !== e.modelRevision) return 'MODEL_REVISION_MISMATCH';
    if (!registryVerified(live.registry) || bareHex(live.registry.artifactDigest) !== bareHex(e.artifactDigest)) return 'REPRESENTATION_REGISTRY_UNVERIFIED';
    if (representationId === EG2_REPRESENTATION_ID_V1 && live.registry.upstreamRevision !== live.modelRevisions[0]) return 'REGISTRY_MODEL_REVISION_MISMATCH';
    if (!live.writerSha256 || live.writerSha256 !== e.writer.sha256) return 'WRITER_FILE_MISMATCH';
    if (live.ledgerDigest !== e.ledgerDigest) return 'LEDGER_DIGEST_MISMATCH';
    return null;
  });
}

/**
 * LATENT_FAMILY_PROVEN. Required only when a latent lane is projected (evaluateProjectionGatesV1).
 * PASS: one valid LatentSourceManifestV1 for each of latent_256/128/64 from one checkpoint, bound to the
 * sealed ordinal map and to verified registry artifacts, and the live per-row ledger (semantic input
 * digest plus the three latent digests) equals the ledger sealed at derivation time.
 * Not proven: that the encoder was really run, or that the manifests' tensor checksums match a tensor
 * file, because no tensor is read here. Rows are chunk grain; the ordinal map is packet grain.
 * The manifest contract accepts only prefix-derived 128/64. The newer learned latent_128 architecture
 * needs a new manifest version before it can pass.
 */
export function evaluateLatentFamilyEvidenceV1(input) {
  return decide({ ...input, representationId: null }, 'LATENT_FAMILY_PROVEN', (e, live, owners) => {
    const manifests = e.manifests.map((manifest) => owners.latentSourceManifestV1Schema.parse(manifest));
    const byId = Object.fromEntries(manifests.map((m) => [m.output.representationId, m]));
    if (manifests.length !== 3 || LATENT_REPRESENTATION_IDS_V1.some((id) => !byId[id])) return 'LATENT_FAMILY_INCOMPLETE';
    if (!live.ordinalMap?.sealed) return 'ORDINAL_MAP_NOT_SEALED';
    const parent = byId.latent_256;
    for (const m of manifests) {
      if (m.candidateOrdinalMapChecksum !== live.ordinalMap.checksum
        || m.candidateSnapshotRevision !== live.ordinalMap.candidateSnapshotRevision
        || m.candidateCount !== live.ordinalMap.candidates.length) return 'ORDINAL_MAP_MISMATCH';
      if (stableJson(m.inputRepresentation) !== stableJson(parent.inputRepresentation)
        || stableJson(m.latentFamily) !== stableJson(parent.latentFamily)) return 'LATENT_MANIFESTS_DISAGREE';
      if (m !== parent && (m.output.origin.parentVectorsChecksum !== parent.outputVectorsChecksum
        || m.output.origin.parentRepresentationRevision !== parent.output.representationRevision)) return 'LATENT_PARENT_MISMATCH';
      const row = live.registry?.[m.output.representationId];
      if (!registryVerified(row) || bareHex(row.artifactDigest) !== m.latentFamily.modelChecksum) return 'REPRESENTATION_REGISTRY_UNVERIFIED';
    }
    if (!live.rowCount) return 'LIVE_COHORT_EMPTY';
    if (live.qualifiedRowCount !== live.rowCount) return 'LIVE_ROWS_UNQUALIFIED';
    if (live.checkpointRevisions?.length !== 1 || live.checkpointRevisions[0] !== parent.latentFamily.checkpointRevision) return 'CHECKPOINT_REVISION_MISMATCH';
    if (e.rowCount !== live.rowCount) return 'ROW_COUNT_MISMATCH';
    if (live.ledgerDigest !== e.ledgerDigest) return 'LEDGER_DIGEST_MISMATCH';
    return null;
  });
}

/**
 * PROJECTIONS_CHECKSUM_ALIGNED, per representation.
 * PASS: every primary Qdrant mapping of the representation is listed and bound to the admitted
 * workspace; every listed projection has the live input ledger digest and the sealed ordinal-map
 * checksum, no readback mismatches, and point counts equal to the live source rows; and the audit's own
 * sample of points matches PostgreSQL.
 * Not proven: vector equality (quantized/normalized vectors differ from the source), identity of points
 * outside the sample, or any graph or GPU projection. Point payloads do not carry the ordinal checksum,
 * so that field is the producer's statement checked against the sealed map.
 */
export function evaluateProjectionAlignmentEvidenceV1(input) {
  return decide(input, 'PROJECTIONS_CHECKSUM_ALIGNED', (e, live) => {
    const key = projectionKeyV1;
    const mappings = live.mappings ?? [];
    const required = mappings.filter((m) => m.isPrimary).map(key);
    const listed = e.projections.map(key);
    if (required.length === 0) return 'NO_PRIMARY_PROJECTION_MAPPING';
    if (!unique(listed)) return 'DUPLICATE_PROJECTION';
    if (required.some((k) => !listed.includes(k))) return 'PROJECTION_NOT_COVERED';
    if (!live.ordinalMap?.sealed) return 'ORDINAL_MAP_NOT_SEALED';
    if (!live.rowCount) return 'LIVE_COHORT_EMPTY';
    if (live.qualifiedRowCount !== live.rowCount) return 'LIVE_ROWS_UNQUALIFIED';
    for (const p of e.projections) {
      const mapping = mappings.find((m) => key(m) === key(p));
      if (!mapping) return 'PROJECTION_NOT_MAPPED';
      if (mapping.workspaceRevision !== e.workspaceRevision) return 'PROJECTION_MAPPING_WRONG_WORKSPACE_REVISION';
      if (p.inputLedgerDigest !== live.ledgerDigest) return 'INPUT_LEDGER_MISMATCH';
      if (p.ordinalMapChecksum !== live.ordinalMap.checksum) return 'ORDINAL_MAP_MISMATCH';
      if (p.readbackMismatchCount !== 0 || p.preparedCount !== live.rowCount || p.readbackVerifiedCount !== live.rowCount) return 'READBACK_INCOMPLETE';
      const observed = live.collections?.[key(p)];
      if (!observed) return 'LIVE_PROJECTION_UNREADABLE';
      if (observed.totalCount !== live.rowCount || observed.admittedCount !== live.rowCount) return 'LIVE_POINT_COUNT_MISMATCH';
      if (observed.sample?.length !== Math.min(PROJECTION_SAMPLE_SIZE_V1, live.rowCount)
        || !unique(observed.sample.map((s) => s.pointId))
        || observed.sample.some((s) => s.matched !== true)) return 'LIVE_POINT_SAMPLE_MISMATCH';
    }
    return null;
  });
}
export const projectionKeyV1 = (p) => `${p.collection}\0${p.vectorName}\0${p.dimensions}`;

/**
 * BITFROST_KEYS_DERIVABLE, per representation. Async: it runs the existing V3 cache reader.
 * PASS: at least one entry; for each, the key rebuilt from its identity is the recorded key, the identity
 * is bound to the admitted workspace, representation, candidate snapshot and sealed ordinal map, and the
 * value the audit read is live with a bounded TTL, has the recorded hash, belongs to the admitted packet,
 * and is a HIT for the existing reader.
 * Not proven: that uncached packets would derive and round-trip, or any caller's embed-allowed policy.
 * Entries expire, so this check returns to its lower verdict when they do.
 */
export async function evaluateBitfrostEvidenceV1(input) {
  const { evidence: e, live = {}, owners = {}, representationId } = input;
  const reads = new Map();
  let readerError = null;
  if (checkGateEvidenceEnvelopeV1({ ...input, checkId: 'BITFROST_KEYS_DERIVABLE' }) === null) {
    try {
      for (const entry of e.entries) {
        const observed = live.cache?.[entry.cacheKey];
        const packet = live.packetsByKey?.get(entry.packetKey);
        if (typeof observed?.raw !== 'string' || !packet) continue;
        const id = entry.identity;
        reads.set(entry.cacheKey, await owners.readAcePacketV3FromBitfrostV1({ get: async (key) => live.cache[key]?.raw ?? null }, {
          cacheIdentity: id,
          expected: {
            packet_key: entry.packetKey, source_revision: packet.source_revision,
            workspace_revision: e.workspaceRevision, representation_id: representationId,
            representation_revision: id.representationRevision, feature_revision: id.featureRevision,
            graph_revision: id.graphRevision, producer_revision: id.producerRevision, packet_checksum: id.artifactChecksum,
          },
          embedAllowedPacketKeys: new Set([entry.packetKey]),
        }));
      }
    } catch (error) { readerError = error; }
  }
  return decide(input, 'BITFROST_KEYS_DERIVABLE', () => {
    if (readerError) throw readerError;
    if (e.entries.length === 0) return 'NO_CACHE_ENTRIES';
    if (!unique(e.entries.map((x) => x.cacheKey)) || !unique(e.entries.map((x) => x.packetKey))) return 'DUPLICATE_CACHE_ENTRY';
    if (!live.ordinalMap?.sealed) return 'ORDINAL_MAP_NOT_SEALED';
    for (const entry of e.entries) {
      const id = entry.identity;
      if (owners.buildAceBitfrostCacheKeyV1(id) !== entry.cacheKey) return 'CACHE_KEY_NOT_DERIVABLE';
      if (id.workspaceRevision !== e.workspaceRevision || id.representationId !== representationId) return 'CACHE_IDENTITY_MISMATCH';
      if (id.ordinalMapChecksum !== live.ordinalMap.checksum || id.candidateSnapshotRevision !== live.ordinalMap.candidateSnapshotRevision) return 'ORDINAL_MAP_MISMATCH';
      const packet = live.packetsByKey?.get(entry.packetKey);
      if (!packet || packet.source_revision !== id.sourceRevision) return 'PACKET_NOT_ADMITTED';
      const observed = live.cache?.[entry.cacheKey];
      if (typeof observed?.raw !== 'string') return 'CACHE_KEY_NOT_LIVE';
      if (!(observed.ttlSeconds >= 1 && observed.ttlSeconds <= BITFROST_MAX_TTL_SECONDS_V1)) return 'CACHE_TTL_UNBOUNDED';
      if (sha256TextV1(observed.raw) !== entry.payloadSha256) return 'CACHE_PAYLOAD_MISMATCH';
      const read = reads.get(entry.cacheKey);
      if (read?.status !== 'HIT') return `CACHE_READBACK_REFUSED:${read?.reason ?? 'NO_READ'}`;
      if (![packet.source_ref, packet.canonical_source_ref].includes(read.packet.identity.source_ref)) return 'PACKET_NOT_ADMITTED';
    }
    return null;
  });
}

/**
 * ACE_EVIDENCE_GROUNDED, per representation.
 * PASS: the selected ordinals come from the recorded retrieval and resolve in the sealed ordinal map to
 * live admitted packets; every AcePacketV3 verifies with a CURRENT source and semantic section for this
 * representation and non-empty evidence refs; and the bridge receipt's packet-set checksum and the
 * ContextManifestV2 identity both recompute.
 * Not proven: that SearchRuntime really served the request (there is no signed or stored retrieval
 * receipt to read back), that each evidence ref resolves, or that an answer is supported by its evidence.
 */
export function evaluateAceGroundingEvidenceV1(input) {
  return decide(input, 'ACE_EVIDENCE_GROUNDED', (e, live, owners, { representationId }) => {
    const bridge = owners.acePacketV3ContextManifestBridgeReceiptV1Schema.parse(e.bridgeReceipt);
    if (e.packets.length === 0) return 'NO_SELECTED_PACKETS';
    const map = live.ordinalMap;
    if (!map?.sealed) return 'ORDINAL_MAP_NOT_SEALED';
    if (bridge.ordinalMapChecksum !== map.checksum || bridge.candidateSnapshotRevision !== map.candidateSnapshotRevision) return 'ORDINAL_MAP_MISMATCH';

    const ordinals = e.packets.map((p) => p.candidateOrdinal);
    if (ordinals.some((o, i) => i > 0 && o <= ordinals[i - 1])) return 'SELECTED_ORDINALS_INVALID';
    if (stableJson(bridge.selectedOrdinals) !== stableJson(ordinals) || bridge.packetCount !== ordinals.length
      || bridge.evidenceBindings.length !== ordinals.length) return 'BRIDGE_SELECTION_MISMATCH';
    const retrieved = new Set(e.retrieval.candidateOrdinals);
    if ([...retrieved].some((o) => !map.candidates[o]) || ordinals.some((o) => !retrieved.has(o))) return 'SELECTION_NOT_RETRIEVED';

    const projection = [];
    const evidenceRefs = new Set();
    for (const [i, { candidateOrdinal, packet: raw }] of e.packets.entries()) {
      const packet = owners.verifyAcePacketV3(raw);
      const id = packet.identity;
      const candidate = map.candidates[candidateOrdinal];
      const admitted = live.packetsByKey?.get(id.packet_key);
      if (candidate?.packetKey !== id.packet_key || !admitted || id.workspace_revision !== e.workspaceRevision
        || id.source_revision !== admitted.source_revision || id.source_revision !== candidate.sourceRevision
        || ![admitted.source_ref, admitted.canonical_source_ref].includes(id.source_ref)) return 'PACKET_NOT_ADMITTED';
      if (id.representation_id !== representationId || packet.semantic.status !== 'CURRENT' || !id.representation_revision) return 'PACKET_REPRESENTATION_NOT_CURRENT';
      if (packet.source.status !== 'CURRENT' || packet.source.revision !== id.source_revision) return 'PACKET_SOURCE_NOT_CURRENT';
      const binding = bridge.evidenceBindings[i];
      if (binding.candidateOrdinal !== candidateOrdinal || binding.packetKey !== id.packet_key
        || binding.sourceRef !== id.source_ref || binding.sourceRevision !== id.source_revision) return 'EVIDENCE_BINDING_MISMATCH';
      if (binding.evidenceRefs.length === 0) return 'EVIDENCE_REFS_EMPTY';
      binding.evidenceRefs.forEach((ref) => evidenceRefs.add(ref));
      projection.push({
        candidateOrdinal, packetKey: id.packet_key, sourceRevision: id.source_revision, workspaceRevision: id.workspace_revision,
        representationRevision: id.representation_revision,
        graphRevision: packet.topology.status === 'CURRENT' ? id.graph_revision : null,
        packetChecksum: packet.integrity.packet_checksum,
      });
    }
    if (projection.some((p) => p.representationRevision !== bridge.representationRevision || p.graphRevision !== bridge.graphRevision)) return 'BRIDGE_REVISION_MISMATCH';
    if (owners.canonicalSha256V1({ schema: 'atlas.ace-context-selected-packet-set.v1', packets: projection }) !== bridge.selectedPacketSetChecksum) return 'PACKET_SET_CHECKSUM_MISMATCH';

    const m = e.manifest;
    const rebuilt = owners.buildContextManifestV2(m?.v1, m?.identityInput);
    if (rebuilt.identityChecksum !== m.identityChecksum || rebuilt.identityChecksum !== bridge.contextManifestIdentityChecksum) return 'CONTEXT_MANIFEST_IDENTITY_MISMATCH';
    owners.verifyContextManifestV2Selection(rebuilt, { snapshotId: map.candidateSnapshotRevision, ordinalMapChecksum: map.checksum, selectedOrdinals: ordinals });
    const revisions = rebuilt.identityInput.evidenceRevisions;
    if (rebuilt.v1.snapshotId !== map.candidateSnapshotRevision || rebuilt.identityInput.ordinalMapChecksum !== map.checksum) return 'ORDINAL_MAP_MISMATCH';
    if (revisions.representationRevision !== bridge.representationRevision || revisions.featureRevision !== bridge.featureRevision
      || (rebuilt.identityInput.workspaceRevision ?? e.workspaceRevision) !== e.workspaceRevision) return 'CONTEXT_MANIFEST_REVISION_MISMATCH';
    if (rebuilt.v1.requestId !== e.retrieval.requestId || rebuilt.v1.query !== e.retrieval.query || !rebuilt.identityInput.queryChecksum) return 'RETRIEVAL_REQUEST_MISMATCH';
    if (stableJson([...rebuilt.v1.evidenceRefs].sort()) !== stableJson([...evidenceRefs].sort())
      || stableJson(rebuilt.v1.selectedNodeKeys) !== stableJson(projection.map((p) => p.packetKey))) return 'CONTEXT_MANIFEST_EVIDENCE_MISMATCH';
    return null;
  });
}
