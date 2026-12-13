import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { decodeSourceUtf8V1, sourceBytesMatchRevisionV1 } from './source-byte-revision-v1.mjs';
import { validateOrfCandidateMapPinsV1 } from '../../../sveltekit-frontend/src/lib/server/atlas/retrieval/orf-feature-row-reader-v1.ts';
import {
  buildObservationFeatureRegistry,
  compileObservationFeatures,
  observationFeatureChecksum,
} from '../../../packages/parent-atlas/src/core/observation-feature-compiler.ts';
import {
  buildOrfAstFeatureRegistryProposalEnvelopeV1,
  ORF_AST_FEATURE_DEFINITION_PROPOSAL_V1,
} from './orf-ast-feature-definition-proposal-v1.mjs';

function sha256Json(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
}

export function compileLiveAstObservationProposalV1(
  proof: Record<string, any>,
  rootObservation?: Record<string, any>,
  registryProposal?: Record<string, any>,
  readback?: { sourceBytes: Uint8Array; mapPins?: Parameters<typeof validateOrfCandidateMapPinsV1>[0] },
) {
  const { checksum, ...payload } = proof;
  if (proof.schema !== 'atlas.live-packet-symbol-ast-observation-proof.v1'
    || proof.status !== 'READ_ONLY_SOURCE_AND_AST_OBSERVATION_MATCH'
    || typeof checksum !== 'string'
    || sha256Json(payload) !== checksum
    || !Number.isInteger(proof.spanMismatchCount) || proof.spanMismatchCount < 0
    || proof.canonicalAuthority !== false
    || proof.persistentStoreWritesPerformed !== false) {
    throw new Error('LIVE_AST_PROOF_NOT_VERIFIED');
  }

  const binding = proof.exactBinding;
  if (!binding || binding.admissionStatus !== 'PROPOSAL_ONLY'
    || binding.canonicalAuthority !== false
    || !binding.packetKey || !binding.symbolVersionId || !binding.sourceRef
    || !binding.sourceRevision || !binding.workspaceRevision
    || !Number.isInteger(binding.byteStart) || binding.byteStart < 0
    || !Number.isInteger(binding.byteEnd) || binding.byteEnd <= binding.byteStart
    || binding.sourceBytesChecksum !== binding.sourceRevision
    || !/^[a-f0-9]{64}$/.test(String(binding.spanChecksum ?? ''))
    || !binding.astObservation || binding.astObservation.canonical_authority !== false
    || binding.astObservation.source_ref !== binding.sourceRef
    || binding.astObservation.source_revision !== binding.sourceRevision
    || binding.astObservation.byte_start !== binding.byteStart
    || binding.astObservation.matched_text_hash !== binding.spanChecksum
    || binding.astObservation.byte_end !== binding.byteEnd) {
    throw new Error('LIVE_AST_BINDING_NOT_QUALIFIED');
  }

  if (rootObservation && !isDeepStrictEqual(rootObservation, binding.astObservation)) {
    throw new Error('ROOT_OBSERVATION_PROOF_MISMATCH');
  }
  const astObservation = rootObservation ?? binding.astObservation;
  if (readback) {
    const bytes = readback.sourceBytes;
    if (!sourceBytesMatchRevisionV1(bytes, binding.sourceRevision) || binding.byteEnd > bytes.length) {
      throw new Error('AST_SOURCE_READBACK_MISMATCH');
    }
    const span = bytes.subarray(binding.byteStart, binding.byteEnd);
    decodeSourceUtf8V1(span);
    if (createHash('sha256').update(span).digest('hex') !== binding.spanChecksum) {
      throw new Error('AST_SPAN_READBACK_MISMATCH');
    }
  }
  let mapIdentity = null;
  if (readback?.mapPins !== undefined) {
    const map = validateOrfCandidateMapPinsV1(readback.mapPins);
    const candidate = map.candidates.find(c => c.packetKey === binding.packetKey);
    if (!candidate || candidate.degradedIdentity || candidate.sourceRef !== binding.sourceRef
      || candidate.sourceRevision !== binding.sourceRevision || candidate.workspaceRevision !== binding.workspaceRevision
      || candidate.symbolVersionId !== binding.symbolVersionId) throw new Error('AST_CANDIDATE_BINDING_MISMATCH');
    mapIdentity = { candidateSnapshotRevision: map.candidateSnapshotRevision, ordinalMapChecksum: map.ordinalMapChecksum,
      canonicalId: candidate.canonicalId, candidateOrdinal: candidate.candidateOrdinal };
  }

  const definitions = ORF_AST_FEATURE_DEFINITION_PROPOSAL_V1.map(({ feature_id, family, value_kind, description, evidence_requirements, missing_value_policy }) => ({
    feature_id, family, value_kind, description, evidence_requirements, missing_value_policy,
  }));
  const registryRevision = `proposal:sha256:${observationFeatureChecksum(definitions)}`;
  const registry = buildObservationFeatureRegistry({ registryRevision, definitions });
  const expectedRegistryProposal = buildOrfAstFeatureRegistryProposalEnvelopeV1(registry);
  if (!registryProposal || !isDeepStrictEqual(registryProposal, expectedRegistryProposal)) {
    throw new Error('ORF_REGISTRY_PROPOSAL_ARTIFACT_MISMATCH');
  }
  const row = compileObservationFeatures({
    candidateId: mapIdentity?.canonicalId ?? binding.packetKey,
    rowOrdinal: mapIdentity?.candidateOrdinal ?? 0,
    sourceRef: binding.sourceRef,
    sourceRevision: binding.sourceRevision,
    workspaceRevision: binding.workspaceRevision,
    rowIdentityChecksum: observationFeatureChecksum({
      ...(mapIdentity ? { mapIdentity } : {}),
      packetKey: binding.packetKey,
      symbolVersionId: binding.symbolVersionId,
      sourceRef: binding.sourceRef,
      sourceRevision: binding.sourceRevision,
      workspaceRevision: binding.workspaceRevision,
    }),
    registry,
    astObservations: [astObservation],
  });

  return {
    schema: 'atlas.orf-live-ast-proposal-compile-proof.v1',
    status: 'PROPOSAL_COMPILE_PROVEN',
    inputProofChecksum: checksum,
    packetKey: binding.packetKey,
    symbolVersionId: binding.symbolVersionId,
    sourceRef: binding.sourceRef,
    sourceRevision: binding.sourceRevision,
    workspaceRevision: binding.workspaceRevision,
    observationId: binding.astObservation.observation_id,
    rootObservationChecksum: rootObservation ? sha256Json(rootObservation) : null,
    featureRegistryRevision: registry.registry_revision,
    featureRegistryChecksum: registry.registry_checksum,
    featureRegistryProposalRevision: registryProposal.proposal_revision,
    featureRegistryProposalChecksum: registryProposal.proposal_checksum,
    featureIds: row.ast_features.map((feature) => feature.feature_id),
    featureOrdinals: row.ast_features.map((feature) => feature.feature_ordinal),
    observationRefs: row.observation_refs,
    compiledFeatureRowProposal: row,
    compiledFeatureRowChecksum: observationFeatureChecksum(row),
    featureRowStatus: 'PROPOSAL_ONLY',
    mapIdentity,
    sourceBytesVerified: Boolean(readback),
    rowOrdinalScope: mapIdentity ? 'CANDIDATE_ORDINAL_MAP' : 'SINGLE_PROOF_LOCAL_ONLY',
    registryApproval: 'REQUIRED_NOT_PRESENT',
    runtimeEligible: false,
    canonicalAuthority: false,
    persistentStoreWritesPerformed: false,
  };
}
