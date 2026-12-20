import type { SearchResult } from '../../retrieval/search-runtime.js';
import { buildAceContextManifestAdmissionV1 } from '../context/ace-context-manifest-admission-v1.js';
import type { ChunkRetrievalProfileV2 } from './chunk-retrieval-profile-v2.js';
import { buildCandidateFeatureMatrix } from '../../retrieval/retrieval-candidate-feature-matrix-v1.js';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import {
  bindEvidenceToCandidateFeatureTileV1, buildCandidateFeatureTileV1,
  type EvidenceQualifiedFeatureTileV1,
} from '../tensors/candidate-feature-tile-v1.js';
import type { NaryFactProposalV1 } from '../graph/nary-fact-proposal-v1.js';
import { DomainClassificationV1Schema as OkfDomainClassificationV1Schema, type DomainClassificationV1 as OkfDomainClassificationV1 } from '../contracts/okf-cross-domain-v1.js';
import { CANONICAL_DOMAINS, DOMAIN_TAXONOMY_VERSION } from '../domain-taxonomy.js';
import {
  compileSearchRuntimeLiveFeatureJoinV1,
  type SearchRuntimeLiveFeatureJoinV1,
  type SearchRuntimeLiveFeatureSupplementV1,
} from './search-runtime-live-feature-join-v1.js';

export interface SearchRuntimeContextManifestShadowSourceRowsV1 {
  profiles: readonly ChunkRetrievalProfileV2[];
  supplements: readonly SearchRuntimeLiveFeatureSupplementV1[];
}

export interface SearchRuntimeContextManifestShadowConfigV1 {
  requestId: string;
  policyRevision: string;
  workspaceRevision: string;
  representationRevision: string;
  candidateSnapshotRevision: string;
  producerRevision: string;
  taskKind: string;
  retrievalPolicyRevision: string;
  acePlaybookRevision: string;
  tokenBudget: number;
  graphRevision: string;
  ontologyRevision?: string | null;
  modelRevision?: string | null;
  promptTemplateRevision?: string | null;
  /** Optional read-only tile evidence from the existing revision-qualified reader. */
  featureTile?: {
    featureNames: readonly string[];
    lineageRepositoryId?: string;
    resolveEvidence?: (input: { requestId: string; workspaceRevision: string; graphRevision: string; snapshotChecksum: string;
      identities: readonly { canonicalId: string; packetKey: string; sourceRef: string; sourceRevision: string; chunkRowId?: string }[] }) => Promise<{
      naryProposals: readonly NaryFactProposalV1[];
      domainClassifications: readonly { packetKey: string; classification: OkfDomainClassificationV1 }[];
      packetBindings?: readonly { packetKey: string; canonicalPacketKey: string; chunkRowId: string;
        sourceRef: string; sourceRevision: string; workspaceRevision: string; evidenceRefs: readonly string[] }[];
    } | null>;
  };
  resolveFeatureSources: (input: {
    requestId: string;
    packets: SearchResult['packets'];
    workspaceRevision: string;
    representationRevision: string;
  }) => Promise<SearchRuntimeContextManifestShadowSourceRowsV1 | null>;
}

export type SearchRuntimeContextManifestShadowV1 =
  | {
      schema: 'atlas.search-runtime-context-manifest-shadow.v1';
      status: 'UNAVAILABLE';
      reason:
        | 'REVISION_QUALIFIED_FEATURE_SOURCE_PROVIDER_NOT_CONFIGURED'
        | 'REVISION_QUALIFIED_FEATURE_SOURCES_UNAVAILABLE'
        | 'FEATURE_SOURCE_PROVIDER_FAILED';
      join: null;
      manifest: null;
      writesPerformed: false;
      canonicalAuthority: false;
      rankingPromotion: false;
    }
  | {
      schema: 'atlas.search-runtime-context-manifest-shadow.v1';
      status: 'BLOCKED';
      reason:
        | 'LIVE_FEATURE_JOIN_BLOCKED'
        | 'EMPTY_CANDIDATE_SET'
        | 'MANIFEST_GRAPH_REVISION_MISMATCH'
        | 'CONTEXT_MANIFEST_VALIDATION_FAILED'
        | 'FEATURE_TILE_EVIDENCE_UNAVAILABLE_OR_INVALID';
      join: SearchRuntimeLiveFeatureJoinV1 | null;
      manifest: null;
      writesPerformed: false;
      canonicalAuthority: false;
      rankingPromotion: false;
    }
  | {
      schema: 'atlas.search-runtime-context-manifest-shadow.v1';
      status: 'ADMITTED';
      reason: null;
      join: SearchRuntimeLiveFeatureJoinV1;
      manifest: ReturnType<typeof buildAceContextManifestAdmissionV1>;
      featureTile?: EvidenceQualifiedFeatureTileV1;
      tileManifestBinding?: { snapshotChecksum: string; tileChecksum: string; evidenceBindingChecksum: string;
        manifestIdentityChecksum: string; checksum: string };
      writesPerformed: false;
      canonicalAuthority: false;
      rankingPromotion: false;
    };

export async function runSearchRuntimeContextManifestShadowV1(input: {
  /** Exact request query, when assembling a request-bound manifest. */
  query?: string;
  response: {
    packets: SearchResult['packets'];
    provenance: Pick<SearchResult['provenance'], 'readOnly'>;
  };
  config?: SearchRuntimeContextManifestShadowConfigV1;
}): Promise<SearchRuntimeContextManifestShadowV1> {
  if (!input.config) {
    return {
      schema: 'atlas.search-runtime-context-manifest-shadow.v1',
      status: 'UNAVAILABLE',
      reason: 'REVISION_QUALIFIED_FEATURE_SOURCE_PROVIDER_NOT_CONFIGURED',
      join: null,
      manifest: null,
      writesPerformed: false,
      canonicalAuthority: false,
      rankingPromotion: false,
    };
  }

  if (input.response.packets.length === 0) {
    return {
      schema: 'atlas.search-runtime-context-manifest-shadow.v1',
      status: 'BLOCKED',
      reason: 'EMPTY_CANDIDATE_SET',
      join: null,
      manifest: null,
      writesPerformed: false,
      canonicalAuthority: false,
      rankingPromotion: false,
    };
  }

  const config = input.config;
  let sources: SearchRuntimeContextManifestShadowSourceRowsV1 | null;
  try {
    sources = await config.resolveFeatureSources({
      requestId: config.requestId,
      packets: input.response.packets,
      workspaceRevision: config.workspaceRevision,
      representationRevision: config.representationRevision,
    });
  } catch {
    return {
      schema: 'atlas.search-runtime-context-manifest-shadow.v1',
      status: 'UNAVAILABLE',
      reason: 'FEATURE_SOURCE_PROVIDER_FAILED',
      join: null,
      manifest: null,
      writesPerformed: false,
      canonicalAuthority: false,
      rankingPromotion: false,
    };
  }
  if (!sources) {
    return {
      schema: 'atlas.search-runtime-context-manifest-shadow.v1',
      status: 'UNAVAILABLE',
      reason: 'REVISION_QUALIFIED_FEATURE_SOURCES_UNAVAILABLE',
      join: null,
      manifest: null,
      writesPerformed: false,
      canonicalAuthority: false,
      rankingPromotion: false,
    };
  }

  if (sources.profiles.some((profile) => profile.revisions.graphRevision !== config.graphRevision)) {
    return {
      schema: 'atlas.search-runtime-context-manifest-shadow.v1',
      status: 'BLOCKED',
      reason: 'MANIFEST_GRAPH_REVISION_MISMATCH',
      join: null,
      manifest: null,
      writesPerformed: false,
      canonicalAuthority: false,
      rankingPromotion: false,
    };
  }

  const join = compileSearchRuntimeLiveFeatureJoinV1({
    requestId: config.requestId,
    policyRevision: config.policyRevision,
    workspaceRevision: config.workspaceRevision,
    representationRevision: config.representationRevision,
    candidateSnapshotRevision: config.candidateSnapshotRevision,
    producerRevision: config.producerRevision,
    taskKind: config.taskKind,
    response: input.response,
    profiles: sources.profiles,
    supplements: sources.supplements,
  });

  if (join.status !== 'ADMITTED' || !join.snapshot) {
    return {
      schema: 'atlas.search-runtime-context-manifest-shadow.v1',
      status: 'BLOCKED',
      reason: 'LIVE_FEATURE_JOIN_BLOCKED',
      join,
      manifest: null,
      writesPerformed: false,
      canonicalAuthority: false,
      rankingPromotion: false,
    };
  }

  let featureTile: EvidenceQualifiedFeatureTileV1 | undefined;
  if (config.featureTile) {
    try {
      const snapshot = join.snapshot;
      const identities = snapshot.rows.map((row, rowOrdinal) => {
        if (!row.packetKey || !row.sourceRef || row.candidateOrdinal !== rowOrdinal ||
            row.workspaceRevision !== config.workspaceRevision) throw new Error('TILE_IDENTITY_INVALID');
        return {
          candidateOrdinal: row.candidateOrdinal, rowOrdinal, canonicalId: row.canonicalId,
          packetKey: row.packetKey, symbolVersionId: row.symbolVersionId,
          sourceRef: row.sourceRef, sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision,
        };
      });
      const byPacket = new Map(join.projections?.map((projection) => [projection.packet_key, projection]));
      if (!join.projections || byPacket.size !== identities.length ||
          identities.some((identity) => !byPacket.has(identity.packetKey))) throw new Error('TILE_PROJECTION_BINDING_INVALID');
      const matrix = buildCandidateFeatureMatrix(identities.map((identity) => byPacket.get(identity.packetKey)!));
      const tile = buildCandidateFeatureTileV1({
        adapter: { matrix, identities, featureRevision: snapshot.featureRevision,
          matrixChecksum: `sha256:${canonicalSha256V1(Array.from(matrix.candidate_features))}`,
          identityChecksum: `sha256:${canonicalSha256V1(identities)}` },
        candidateOrdinals: identities.map((identity) => identity.candidateOrdinal),
        featureNames: config.featureTile.featureNames,
      });
      const resolveEvidence = config.featureTile.resolveEvidence ??
        (await import('./qualified-feature-tile-evidence-reader-v1.js')).createQualifiedFeatureTileEvidenceReaderV1({
          lineageRepositoryId: config.featureTile.lineageRepositoryId,
        });
      const packetsByKey = new Map(input.response.packets.map((packet) => [packet.packet_key, packet]));
      const evidence = await resolveEvidence({ requestId: config.requestId,
        workspaceRevision: config.workspaceRevision, graphRevision: config.graphRevision,
        snapshotChecksum: snapshot.snapshotChecksum, identities: identities.map((identity) => ({
          ...identity, chunkRowId: packetsByKey.get(identity.packetKey)?.chunk_id,
        })) });
      if (!evidence) throw new Error('TILE_EVIDENCE_UNAVAILABLE');
      if (evidence.packetBindings?.some((binding) =>
        packetsByKey.get(binding.packetKey)?.chunk_id !== binding.chunkRowId)) {
        throw new Error('TILE_EVIDENCE_CHUNK_MISMATCH');
      }
      const proposalKeys = new Set(evidence.packetBindings?.map((binding) => binding.canonicalPacketKey) ?? []);
      if (evidence.naryProposals.some((proposal) => proposal.admission !== 'ADMITTED' || proposal.graphRevision !== config.graphRevision ||
          (!byPacket.has(proposal.packetKey) && !proposalKeys.has(proposal.packetKey)))) {
        throw new Error('TILE_EVIDENCE_SNAPSHOT_MISMATCH');
      }
      const taxonomyDomainByPacketKey: Record<string, string> = {};
      for (const entry of evidence.domainClassifications) {
        const row = OkfDomainClassificationV1Schema.parse(entry.classification);
        const identity = identities.find((candidate) => candidate.packetKey === entry.packetKey);
        const { classificationId, ...body } = row;
        if (!identity || row.subjectRef !== identity.sourceRef || row.sourceRevision !== identity.sourceRevision ||
            row.taxonomyRevision !== DOMAIN_TAXONOMY_VERSION || row.lifecycle !== 'DERIVED' ||
            !CANONICAL_DOMAINS.some((domain) => domain === row.domainId) ||
            classificationId !== `okf-domain-classification:${canonicalSha256V1(body)}` ||
            Object.hasOwn(taxonomyDomainByPacketKey, entry.packetKey)) throw new Error('TILE_TAXONOMY_BINDING_INVALID');
        taxonomyDomainByPacketKey[entry.packetKey] = row.domainId;
      }
      featureTile = bindEvidenceToCandidateFeatureTileV1({ tile, naryProposals: evidence.naryProposals,
        taxonomyDomainByPacketKey, packetBindings: evidence.packetBindings });
    } catch {
      return { schema: 'atlas.search-runtime-context-manifest-shadow.v1', status: 'BLOCKED',
        reason: 'FEATURE_TILE_EVIDENCE_UNAVAILABLE_OR_INVALID', join, manifest: null,
        writesPerformed: false, canonicalAuthority: false, rankingPromotion: false };
    }
  }

  let manifest: ReturnType<typeof buildAceContextManifestAdmissionV1>;
  try {
    manifest = buildAceContextManifestAdmissionV1({
      snapshot: join.snapshot,
      requestId: config.requestId,
      query: input.query,
      selectedOrdinals: join.snapshot.rows.map((row) => row.candidateOrdinal),
      tokenBudget: config.tokenBudget,
      retrievalPolicyRevision: config.retrievalPolicyRevision,
      acePlaybookRevision: config.acePlaybookRevision,
      representationRevision: config.representationRevision,
      ontologyRevision: config.ontologyRevision,
      modelRevision: config.modelRevision,
      promptTemplateRevision: config.promptTemplateRevision,
      graphRevision: config.graphRevision,
    });
  } catch {
    return {
      schema: 'atlas.search-runtime-context-manifest-shadow.v1',
      status: 'BLOCKED',
      reason: 'CONTEXT_MANIFEST_VALIDATION_FAILED',
      join,
      manifest: null,
      writesPerformed: false,
      canonicalAuthority: false,
      rankingPromotion: false,
    };
  }

  return {
    schema: 'atlas.search-runtime-context-manifest-shadow.v1',
    status: 'ADMITTED',
    reason: null,
    join,
    manifest,
    ...(featureTile ? { featureTile } : {}),
    ...(featureTile ? { tileManifestBinding: (() => {
      const tile = featureTile!;
      const binding = { requestId: config.requestId, snapshotChecksum: join.snapshot!.snapshotChecksum,
        tileChecksum: tile.tile.tileChecksum, evidenceBindingChecksum: tile.evidenceBindingChecksum,
        manifestIdentityChecksum: manifest.manifest.identityChecksum };
      return { snapshotChecksum: binding.snapshotChecksum, tileChecksum: binding.tileChecksum,
        evidenceBindingChecksum: binding.evidenceBindingChecksum, manifestIdentityChecksum: binding.manifestIdentityChecksum,
        checksum: canonicalSha256V1({ schema: 'atlas.tile-manifest-binding.v1', ...binding }) };
    })() } : {}),
    writesPerformed: false,
    canonicalAuthority: false,
    rankingPromotion: false,
  };
}
