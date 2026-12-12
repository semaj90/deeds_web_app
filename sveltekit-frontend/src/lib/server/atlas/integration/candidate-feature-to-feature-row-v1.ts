import {
  pickPageRankAuthorityScore,
  type PageRankAuthorityLike,
} from '../../topology/pagerank-authority.js';
import type { EvidenceLocatorV1 } from '../contracts/evidence-locator-v1.js';
import type { CandidateFeatureRowV1 } from '../features/candidate-feature-row-v1.js';
import { assertRepresentationBindingSet } from '../features/canonical-candidate-v1.js';
import { buildFeatureRowV1, type FeatureRowV1 } from '../ranking/feature-row-v1.js';
import {
  assertSemanticRecipeCompatibilityV1,
  type SemanticEmbeddingRecipeV1,
} from '../../embedding/semantic-recipe-compatibility-v1.js';
import type { LexicalInputProofV1 } from '../contracts/lexical-input-proof-v1.js';
import { sha256Stable } from '../agentic-file-compiler/contracts.js';
import type { AtlasCanonicalAstEvidenceV1 } from './atlas-ast-evidence-reader-v1.js';
import {
  verifyOntologyObservationTupleV1,
  type OntologyObservationTupleV1,
} from '../evidence/ontology-observation-tuple-v1.js';
import type { OntologyLinkedTupleV1 } from '../contracts/ontology-linked-tuple-v1.js';
import { admitGroundedOntologyLinkedTupleV1 } from './grounded-ontology-linked-tuple-admission-v1.js';
import {
  isGenuineQualifiedEvidenceV1,
  type QualifiedEvidenceV1,
} from '../execution/topk-evidence-fetch-v1.js';
import {
  defaultNormalizeRelativeSourceRef,
  verifyActorWorkspaceAccessV1,
  verifyCandidateEvidenceAdmissionV1,
  type AccessVerificationRequest,
  type AccessVerificationResult,
  type ActorWorkspaceGrantProvider,
  type CandidateEvidenceAdmissionResult,
  type CandidateLineage,
  type VerifyAccessOptions,
} from '../authorization/actor-workspace-grant-v1.js';

export interface PromotedPageRankAuthorityV1 extends PageRankAuthorityLike {
  runId?: string | null;
  graphRevision?: string | null;
  status?: string | null;
  didConverge?: boolean | null;
}
export interface PromoteCandidateFeatureRowV1Input {
  candidate: CandidateFeatureRowV1;
  locator: EvidenceLocatorV1;
  pagerank: PromotedPageRankAuthorityV1;
  lexicalEvidence?: LexicalInputProofV1;
  astEvidence?: AtlasCanonicalAstEvidenceV1 & { sourceEvidence: QualifiedEvidenceV1 };
  ontologyEvidence?: readonly OntologyObservationTupleV1[];
  groundedOntologyEvidence?: readonly { tuple: OntologyLinkedTupleV1; sourceBytes: Uint8Array }[];
  semanticEvidence?: {
    packetKey: string;
    canonicalId: string;
    sourceRef: string;
    workspaceRevision: string;
    sourceRevision: string;
    queryRecipe: SemanticEmbeddingRecipeV1;
    documentRecipe: SemanticEmbeddingRecipeV1;
  };
  workspaceAdmission?: CandidateEvidenceAdmissionResult;
  rrf: number;
  freshness: number;
}

function normalizeSha256(value: string): string {
  return value.replace(/^sha256:/i, '').toLowerCase();
}

/**
 * Promotion boundary between the nullable/raw candidate feature envelope and the
 * normalized FeatureRowV1 used by ranking/eval. The adapter joins ONLY
 * promoted and revision-qualified PageRank authority, failing closed on
 * unpromoted, unconverged, corrupt, or revision-mismatched data.
 */
export function promoteCandidateFeatureRowV1(input: PromoteCandidateFeatureRowV1Input): FeatureRowV1 {
  const { candidate, locator, pagerank, workspaceAdmission } = input;

  if (workspaceAdmission) {
    if (!workspaceAdmission.admitted || workspaceAdmission.admissionStatus !== 'ADMITTED') {
      throw new Error(`CANDIDATE_FEATURE_ADMISSION_BLOCKED:${workspaceAdmission.admissionStatus}:${workspaceAdmission.rejectionReason ?? 'DENIED'}`);
    }
    if (workspaceAdmission.sourceRef !== locator.sourceRef || workspaceAdmission.sourceRef !== candidate.sourceRef) {
      throw new Error(`CANDIDATE_FEATURE_ADMISSION_SOURCE_REF_MISMATCH:${workspaceAdmission.sourceRef}:${locator.sourceRef}`);
    }
    if (workspaceAdmission.summaryUpsertAllowed !== false) {
      throw new Error('CANDIDATE_FEATURE_SUMMARY_UPSERT_MUST_REMAIN_BLOCKED');
    }
  }

  if (candidate.canonicalId !== locator.canonicalId) {
    throw new Error(`CANDIDATE_FEATURE_CANONICAL_ID_MISMATCH:${candidate.canonicalId}:${locator.canonicalId}`);
  }
  if (!candidate.packetKey || candidate.packetKey !== locator.packetKey) {
    throw new Error(`CANDIDATE_FEATURE_PACKET_KEY_MISMATCH:${candidate.packetKey ?? ''}:${locator.packetKey ?? ''}`);
  }
  if (!candidate.sourceRef || candidate.sourceRef !== locator.sourceRef) {
    throw new Error(`CANDIDATE_FEATURE_SOURCE_REF_MISMATCH:${candidate.sourceRef ?? ''}:${locator.sourceRef}`);
  }
  if (candidate.workspaceRevision !== locator.workspaceRevision) {
    throw new Error('CANDIDATE_FEATURE_REVISION_MISMATCH:workspace');
  }
  if (candidate.sourceRevision !== locator.sourceRevision) {
    throw new Error('CANDIDATE_FEATURE_REVISION_MISMATCH:source');
  }
  if (candidate.laneMask.includes('lexical') || candidate.lexicalRelevance !== null) {
    const lexicalEvidence = input.lexicalEvidence;
    if (!lexicalEvidence) throw new Error('CANDIDATE_FEATURE_LEXICAL_EVIDENCE_REQUIRED');
    if (lexicalEvidence.packetKey !== candidate.packetKey || lexicalEvidence.packetKey !== locator.packetKey) {
      throw new Error('CANDIDATE_FEATURE_LEXICAL_PACKET_KEY_MISMATCH');
    }
    if (lexicalEvidence.sourceRef !== candidate.sourceRef || lexicalEvidence.sourceRef !== locator.sourceRef) {
      throw new Error('CANDIDATE_FEATURE_LEXICAL_SOURCE_REF_MISMATCH');
    }
    if (lexicalEvidence.workspaceRevision !== candidate.workspaceRevision || lexicalEvidence.workspaceRevision !== locator.workspaceRevision) {
      throw new Error('CANDIDATE_FEATURE_LEXICAL_WORKSPACE_REVISION_MISMATCH');
    }
    if (lexicalEvidence.sourceRevision !== candidate.sourceRevision || lexicalEvidence.sourceRevision !== locator.sourceRevision) {
      throw new Error('CANDIDATE_FEATURE_LEXICAL_SOURCE_REVISION_MISMATCH');
    }
    const { inputChecksum, ...lexicalBody } = lexicalEvidence;
    if (sha256Stable(lexicalBody) !== inputChecksum) {
      throw new Error('CANDIDATE_FEATURE_LEXICAL_PROOF_CHECKSUM_MISMATCH');
    }
    if (!lexicalEvidence.eligible || lexicalEvidence.declaredContentHash !== lexicalEvidence.computedContentHash) {
      throw new Error(`CANDIDATE_FEATURE_LEXICAL_PROOF_NOT_ELIGIBLE:${lexicalEvidence.rejectionReason ?? 'CONTENT_HASH_MISMATCH'}`);
    }
    if (normalizeSha256(lexicalEvidence.computedContentHash) !== normalizeSha256(locator.contentHash)) {
      throw new Error('CANDIDATE_FEATURE_LEXICAL_CONTENT_DIGEST_MISMATCH');
    }
  }
  if (candidate.laneMask.includes('ast') || candidate.astAffinity !== null) {
    const astEvidence = input.astEvidence;
    if (!astEvidence) throw new Error('CANDIDATE_FEATURE_AST_EVIDENCE_REQUIRED');
    if (!candidate.treeNodeId || astEvidence.treeNodeId !== candidate.treeNodeId) {
      throw new Error('CANDIDATE_FEATURE_AST_TREE_NODE_MISMATCH');
    }
    if (astEvidence.canonicalId !== candidate.canonicalId || astEvidence.canonicalId !== locator.canonicalId) {
      throw new Error('CANDIDATE_FEATURE_AST_CANONICAL_ID_MISMATCH');
    }
    if (astEvidence.packetKey !== candidate.packetKey || astEvidence.packetKey !== locator.packetKey) {
      throw new Error('CANDIDATE_FEATURE_AST_PACKET_KEY_MISMATCH');
    }
    if (candidate.symbolVersionId && astEvidence.symbolVersionId !== candidate.symbolVersionId) {
      throw new Error('CANDIDATE_FEATURE_AST_SYMBOL_VERSION_MISMATCH');
    }
    if (astEvidence.sourceRef !== candidate.sourceRef || astEvidence.sourceRef !== locator.sourceRef) {
      throw new Error('CANDIDATE_FEATURE_AST_SOURCE_REF_MISMATCH');
    }
    if (astEvidence.workspaceRevision !== candidate.workspaceRevision || astEvidence.workspaceRevision !== locator.workspaceRevision) {
      throw new Error('CANDIDATE_FEATURE_AST_WORKSPACE_REVISION_MISMATCH');
    }
    if (astEvidence.sourceRevision !== candidate.sourceRevision || astEvidence.sourceRevision !== locator.sourceRevision) {
      throw new Error('CANDIDATE_FEATURE_AST_SOURCE_REVISION_MISMATCH');
    }
    const startByte = astEvidence.startByte === null ? NaN : Number(astEvidence.startByte);
    const endByte = astEvidence.endByte === null ? NaN : Number(astEvidence.endByte);
    if (!astEvidence.sourceContentHash || !Number.isInteger(startByte) || !Number.isInteger(endByte) || startByte < 0 || endByte < startByte) {
      throw new Error('CANDIDATE_FEATURE_AST_SPAN_OR_DIGEST_INVALID');
    }
    if (normalizeSha256(astEvidence.sourceContentHash) !== normalizeSha256(locator.contentHash)) {
      throw new Error('CANDIDATE_FEATURE_AST_CONTENT_DIGEST_MISMATCH');
    }
    if (locator.span && (startByte < locator.span.startByte || endByte > locator.span.endByte)) {
      throw new Error('CANDIDATE_FEATURE_AST_SPAN_OUTSIDE_LOCATOR');
    }
    const sourceEvidence = astEvidence.sourceEvidence;
    if (!isGenuineQualifiedEvidenceV1(sourceEvidence)) {
      throw new Error('CANDIDATE_FEATURE_AST_SOURCE_EVIDENCE_UNVERIFIED');
    }
    if (sourceEvidence.canonicalId !== candidate.canonicalId || sourceEvidence.sourceRef !== candidate.sourceRef
      || sourceEvidence.sourceRevision !== candidate.sourceRevision) {
      throw new Error('CANDIDATE_FEATURE_AST_SOURCE_EVIDENCE_IDENTITY_MISMATCH');
    }
    if (startByte < sourceEvidence.byteStart || endByte > sourceEvidence.byteEnd) {
      throw new Error('CANDIDATE_FEATURE_AST_SPAN_OUTSIDE_VERIFIED_SOURCE_EVIDENCE');
    }
  }
  const astEvidenceRefs = candidate.laneMask.includes('ast') || candidate.astAffinity !== null
    ? input.astEvidence?.sourceEvidence.evidenceRefs ?? []
    : [];
  const ontologyEvidence = (input.ontologyEvidence ?? []).map(verifyOntologyObservationTupleV1);
  for (const tuple of ontologyEvidence) {
    if (tuple.subjectCanonicalId !== candidate.canonicalId || tuple.subjectCanonicalId !== locator.canonicalId) {
      throw new Error('CANDIDATE_FEATURE_ONTOLOGY_SUBJECT_MISMATCH');
    }
    if (tuple.sourceRef !== candidate.sourceRef || tuple.sourceRef !== locator.sourceRef) {
      throw new Error('CANDIDATE_FEATURE_ONTOLOGY_SOURCE_REF_MISMATCH');
    }
    if (tuple.workspaceRevision !== candidate.workspaceRevision || tuple.workspaceRevision !== locator.workspaceRevision) {
      throw new Error('CANDIDATE_FEATURE_ONTOLOGY_WORKSPACE_REVISION_MISMATCH');
    }
    if (tuple.sourceRevision !== candidate.sourceRevision || tuple.sourceRevision !== locator.sourceRevision) {
      throw new Error('CANDIDATE_FEATURE_ONTOLOGY_SOURCE_REVISION_MISMATCH');
    }
  }
  const groundedOntologyEvidence = (input.groundedOntologyEvidence ?? []).map(({ tuple, sourceBytes }) => {
    const admitted = admitGroundedOntologyLinkedTupleV1({
      tuple,
      sourceBytes,
      expectedSourceRevision: candidate.sourceRevision,
    });
    if (admitted.tuple.sourceRef !== candidate.sourceRef || admitted.tuple.sourceRef !== locator.sourceRef) {
      throw new Error('CANDIDATE_FEATURE_GROUNDED_ONTOLOGY_SOURCE_REF_MISMATCH');
    }
    if (admitted.tuple.provenance.workspaceRevision !== candidate.workspaceRevision
      || admitted.tuple.provenance.workspaceRevision !== locator.workspaceRevision) {
      throw new Error('CANDIDATE_FEATURE_GROUNDED_ONTOLOGY_WORKSPACE_REVISION_MISMATCH');
    }
    if (admitted.tuple.packetKey && admitted.tuple.packetKey !== candidate.packetKey) {
      throw new Error('CANDIDATE_FEATURE_GROUNDED_ONTOLOGY_PACKET_KEY_MISMATCH');
    }
    if (admitted.tuple.treeNodeId && admitted.tuple.treeNodeId !== candidate.treeNodeId) {
      throw new Error('CANDIDATE_FEATURE_GROUNDED_ONTOLOGY_TREE_NODE_MISMATCH');
    }
    return admitted.tuple;
  });
  if (candidate.graphRevision === null) throw new Error('CANDIDATE_FEATURE_GRAPH_REVISION_REQUIRED');
  if (candidate.semanticRevision === null) throw new Error('CANDIDATE_FEATURE_SEMANTIC_REVISION_REQUIRED');
  assertRepresentationBindingSet(candidate.representationBindings);
  if (candidate.laneMask.includes('semantic') || candidate.semanticRelevance !== null) {
    const semanticEvidence = input.semanticEvidence;
    if (!semanticEvidence) throw new Error('CANDIDATE_FEATURE_SEMANTIC_EVIDENCE_REQUIRED');
    if (semanticEvidence.packetKey !== candidate.packetKey || semanticEvidence.packetKey !== locator.packetKey) {
      throw new Error('CANDIDATE_FEATURE_SEMANTIC_PACKET_KEY_MISMATCH');
    }
    if (semanticEvidence.canonicalId !== candidate.canonicalId || semanticEvidence.sourceRef !== candidate.sourceRef || semanticEvidence.sourceRef !== locator.sourceRef) {
      throw new Error('CANDIDATE_FEATURE_SEMANTIC_IDENTITY_MISMATCH');
    }
    if (semanticEvidence.workspaceRevision !== candidate.workspaceRevision || semanticEvidence.workspaceRevision !== locator.workspaceRevision) {
      throw new Error('CANDIDATE_FEATURE_SEMANTIC_WORKSPACE_REVISION_MISMATCH');
    }
    if (semanticEvidence.sourceRevision !== candidate.sourceRevision || semanticEvidence.sourceRevision !== locator.sourceRevision) {
      throw new Error('CANDIDATE_FEATURE_SEMANTIC_SOURCE_REVISION_MISMATCH');
    }
    if (semanticEvidence.queryRecipe.representationRevision !== candidate.semanticRevision) {
      throw new Error('CANDIDATE_FEATURE_SEMANTIC_REVISION_MISMATCH');
    }
    assertSemanticRecipeCompatibilityV1({ query: semanticEvidence.queryRecipe, document: semanticEvidence.documentRecipe });
    const semantic768 = candidate.representationBindings.find((binding) => binding.representationId === 'semantic_768');
    if (!semantic768?.available) throw new Error('CANDIDATE_FEATURE_SEMANTIC_768_BINDING_REQUIRED');
    if (semantic768.modelRevision !== semanticEvidence.documentRecipe.modelArtifactRevision) {
      throw new Error('CANDIDATE_FEATURE_SEMANTIC_MODEL_REVISION_MISMATCH');
    }
  }
  if (candidate.crossEncoderAvailable && candidate.crossEncoderCalibratedScore === null) {
    throw new Error('CANDIDATE_FEATURE_CALIBRATED_CROSS_ENCODER_REQUIRED');
  }

  // Enforce promoted and revision-qualified PageRank authority join invariants
  if (!pagerank) {
    throw new Error('CANDIDATE_FEATURE_PAGERANK_REQUIRED');
  }
  if (!pagerank.graphRevision?.trim()) {
    throw new Error('PAGERANK_GRAPH_REVISION_REQUIRED');
  }
  if (pagerank.graphRevision !== candidate.graphRevision) {
    throw new Error(`PAGERANK_GRAPH_REVISION_MISMATCH:${pagerank.graphRevision}:${candidate.graphRevision}`);
  }
  if (pagerank.didConverge === false) {
    throw new Error('PAGERANK_RUN_DID_NOT_CONVERGE');
  }
  if (pagerank.didConverge !== true) {
    throw new Error('PAGERANK_CONVERGENCE_UNVERIFIED');
  }
  if (pagerank.status !== 'promoted') {
    throw new Error(`UNPROMOTED_PAGERANK_DATA_REJECTED:${pagerank.status}`);
  }

  // Resolve score via pickPageRankAuthorityScore (fails closed with PAGERANK_L1_CORRUPT_FAIL_CLOSED if corrupt)
  const resolvedPageRank = pickPageRankAuthorityScore(pagerank);
  if (resolvedPageRank === null) {
    throw new Error('PAGERANK_SCORE_MISSING_FAIL_CLOSED');
  }

  const requiredFeatureValues: Array<[string, number | null]> = [
    ['semanticRelevance', candidate.semanticRelevance],
    ['lexicalRelevance', candidate.lexicalRelevance],
    ['astAffinity', candidate.astAffinity],
    ['domainAffinity', candidate.domainAffinity],
    ['executionUtility', candidate.executionUtility],
  ];
  const missingFeature = requiredFeatureValues.find(([, value]) => value === null || !Number.isFinite(value));
  if (missingFeature) {
    throw new Error(`CANDIDATE_FEATURE_REQUIRED_VALUE_MISSING:${missingFeature[0]}`);
  }

  return buildFeatureRowV1({
    locator,
    featureRevision: candidate.featureRevision,
    graphRevision: candidate.graphRevision,
    semanticRevision: candidate.semanticRevision,
    dense: candidate.semanticRelevance!,
    sparse: candidate.lexicalRelevance!,
    rrf: input.rrf,
    ast: candidate.astAffinity!,
    pagerank,
    pprAffinity: candidate.personalizedPageRank,
    domainAffinity: candidate.domainAffinity!,
    freshness: input.freshness,
    crossEncoder: candidate.crossEncoderAvailable ? candidate.crossEncoderCalibratedScore : null,
    executionUtility: candidate.executionUtility!,
    evidenceRefs: [...new Set([
      ...candidate.evidenceRefs,
      ...astEvidenceRefs,
      ...groundedOntologyEvidence.flatMap((tuple) => tuple.evidenceRefs),
    ])].sort(),
  });
}

export interface PromoteAuthorizedCandidateFeatureRowV1Input extends Omit<PromoteCandidateFeatureRowV1Input, 'workspaceAdmission'> {
  accessRequest: AccessVerificationRequest;
  grantProvider: ActorWorkspaceGrantProvider | null | undefined;
  lineage: CandidateLineage;
  accessOptions?: VerifyAccessOptions;
}

export interface PromoteAuthorizedCandidateFeatureRowV1Result {
  featureRow: FeatureRowV1;
  accessResult: AccessVerificationResult;
  admission: CandidateEvidenceAdmissionResult;
  summaryUpsertStatus: 'SUMMARY_UPSERT_BLOCKED';
  canonicalAuthority: false;
  writesPerformed: false;
}

/**
 * ACTOR-WORKSPACE-GRANT-02: Trusted provider composition + canonical FeatureRow promotion.
 *
 * Enforces:
 * 1. Independently sourced grant verification via ActorWorkspaceGrantProvider.
 * 2. Canonical lineage gate (NES_LEGACY_LINEAGE_BLOCKED overrides even a valid grant).
 * 3. Exact source identity, revision, and packetKey reconciliation against EvidenceLocatorV1.
 * 4. SUMMARY_UPSERT_BLOCKED invariant (summaryUpsertAllowed=false).
 */
export async function promoteAuthorizedCandidateFeatureRowV1(
  input: PromoteAuthorizedCandidateFeatureRowV1Input
): Promise<PromoteAuthorizedCandidateFeatureRowV1Result> {
  const normalizer = input.accessOptions?.sourceNormalizer ?? defaultNormalizeRelativeSourceRef;
  const normalizedRequestedRef = normalizer(input.accessRequest.sourceRef);
  const normalizedLocatorRef = normalizer(input.locator.sourceRef);
  const normalizedLineageRef = normalizer(input.lineage.sourceRef);

  const accessResult = await verifyActorWorkspaceAccessV1(
    input.accessRequest,
    input.grantProvider,
    input.accessOptions
  );

  // Reconcile lineage identity and revisions against canonical locator before admitting
  let effectiveLineage: CandidateLineage = input.lineage;
  if (effectiveLineage.lineageType === 'CANONICAL_ATLAS_V2') {
    if (
      !normalizedRequestedRef ||
      !normalizedLocatorRef ||
      !normalizedLineageRef ||
      normalizedRequestedRef !== normalizedLocatorRef ||
      normalizedLineageRef !== normalizedLocatorRef ||
      effectiveLineage.sourceRevision !== input.locator.sourceRevision ||
      effectiveLineage.workspaceRevision !== input.locator.workspaceRevision ||
      effectiveLineage.canonicalPacketKey !== input.locator.packetKey
    ) {
      effectiveLineage = {
        ...effectiveLineage,
        lineageType: 'UNRESOLVED',
      };
    }
  }

  const admission = verifyCandidateEvidenceAdmissionV1(
    {
      ...accessResult,
      sourceRef: input.locator.sourceRef,
    },
    {
      ...effectiveLineage,
      sourceRef: input.locator.sourceRef,
    }
  );

  const featureRow = promoteCandidateFeatureRowV1({
    ...input,
    workspaceAdmission: admission,
  });

  return {
    featureRow,
    accessResult,
    admission,
    summaryUpsertStatus: 'SUMMARY_UPSERT_BLOCKED',
    canonicalAuthority: false,
    writesPerformed: false,
  };
}
