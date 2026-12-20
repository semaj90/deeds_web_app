import {
  buildAtlasRankInputV1,
  scoreAtlasRankInputWithFeaturesGemm,
  type AtlasRankInputV1,
  type AtlasRankScoringReceiptV1,
  type ValidateRankInputOptions,
} from './atlas-rank-input-adapter-v1.js';
import {
  buildTopKExecutionV1,
  toAlgorithmExecutionReceiptRowV1,
  verifyTopKExecutionReceiptV1,
  type AlgorithmExecutionReceiptRowV1,
  type TopKExecutionV1,
  type TopKTimingV1,
  type TopKVerificationV1,
} from './topk-execution-receipt-v1.js';
import {
  admitTopKEvidenceToContextManifestV1,
  resolveTopKEvidenceV1,
  type GraphifyLifecycleV1,
  type QualifiedEvidenceV1,
  type RejectedEvidenceV1,
  type SourceFetchPortV1,
  type TopKContextAdmissionV1,
} from './topk-evidence-fetch-v1.js';
import { assertCandidateOrdinalMapIntegrityV1, type CandidateOrdinalMapV1 } from '../features/canonical-candidate-v1.js';
import { CANDIDATE_SCALAR_FEATURES, materializeCandidateFeatureColumnar, type CandidateFeatureColumnarV1 } from '../features/candidate-feature-columnar-v1.js';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import type { CandidateFeatureSnapshotV1 } from '../features/candidate-feature-snapshot-v1.js';
import { TILE_CHANNEL_CANONICAL_INDEX } from './atlas-feature-matrix-4x6-v1.js';
import {
  RecommendationEvidenceBundleV1Schema,
  verifyRecommendationEvidenceBundleV1,
  type RecommendationEvidenceBundleV1,
} from '../recommendations/recommendation-evidence-bundle-v1.js';

export interface SearchRuntimeTopKCallerInputV1 {
  promptBinding?: Parameters<typeof admitTopKEvidenceToContextManifestV1>[0]['promptBinding'];
  requestId: string;
  queryDigest: string;
  /** Identity of the query vector actually used by the feature producer. */
  queryRepresentationBinding?: {
    representationId: string; modelRevision: string; recipeRevision: string; queryDigest: string; vectorDigest: string;
  };
  graphRevision: string;
  taxonomyRevision: string;
  featureSchemaRevision: string;
  evidenceRevision: string;
  producerRevision: string;
  tokenBudget: number;
  retrievalPolicyRevision: string;
  acePlaybookRevision: string;
  representationRevision: string;
  ordinalMap: CandidateOrdinalMapV1;
  columnar: CandidateFeatureColumnarV1;
  snapshot: CandidateFeatureSnapshotV1;
  candidateOrdinals?: readonly number[];
  weights?: readonly number[];
  bias?: number;
  k?: number;
  sourceFetchPort: SourceFetchPortV1;
  graphifyLifecycle: GraphifyLifecycleV1;
  /** Optional received evidence bundle. External input: verified and bound before any compute. */
  recommendationEvidence?: unknown;
}

/**
 * Binds a received recommendation evidence bundle to this exact top-K request. Fail closed:
 * any mismatch throws, and nothing is repaired or regenerated. Covers request, workspace,
 * ordinal-map checksum, representation, graph, and per-candidate source revision.
 */
export function bindRecommendationEvidenceToTopKV1(params: {
  requestId: string;
  graphRevision: string;
  representationRevision: string;
  ordinalMap: CandidateOrdinalMapV1;
  ordinals: readonly number[];
  recommendationEvidence: unknown;
}): RecommendationEvidenceBundleV1 {
  const bundle = RecommendationEvidenceBundleV1Schema.parse(params.recommendationEvidence);
  verifyRecommendationEvidenceBundleV1(bundle);
  assertCandidateOrdinalMapIntegrityV1(params.ordinalMap);
  if (bundle.requestId !== params.requestId) throw new Error('RECOMMENDATION_BINDING_REQUEST_MISMATCH');
  if (bundle.workspaceRevision !== params.ordinalMap.workspaceRevision) {
    throw new Error('RECOMMENDATION_BINDING_WORKSPACE_MISMATCH');
  }
  if (bundle.ordinalMapChecksum !== params.ordinalMap.ordinalMapChecksum) {
    throw new Error('RECOMMENDATION_BINDING_ORDINAL_MAP_MISMATCH');
  }
  if (bundle.representationRevision !== params.representationRevision) {
    throw new Error('RECOMMENDATION_BINDING_REPRESENTATION_MISMATCH');
  }
  if (bundle.graphRevision !== null && bundle.graphRevision !== params.graphRevision) {
    throw new Error('RECOMMENDATION_BINDING_GRAPH_MISMATCH');
  }

  const mapByOrdinal = new Map(params.ordinalMap.candidates.map((c) => [c.candidateOrdinal, c]));
  const covered = new Set(bundle.candidateOrdinals);
  for (const ordinal of bundle.candidateOrdinals) {
    if (!mapByOrdinal.has(ordinal)) throw new Error(`RECOMMENDATION_BINDING_ORDINAL_UNKNOWN:${ordinal}`);
  }

  const activeCandidates = params.ordinals.map((o) => mapByOrdinal.get(o)).filter(Boolean) as (typeof params.ordinalMap.candidates)[number][];
  const activeSources = new Set(activeCandidates.map((c) => c.sourceRef));
  const isSingleSourceActiveCohort = activeSources.size <= 1;

  for (const ordinal of params.ordinals) {
    if (!covered.has(ordinal)) throw new Error(`RECOMMENDATION_BINDING_ORDINAL_NOT_COVERED:${ordinal}`);
    const candidate = mapByOrdinal.get(ordinal);
    if (candidate) {
      const bindings = candidate.representationBindings ?? [];
      if ((bundle.representationId === 'semantic_768_eg2_trt_rtx_v1' ||
        bindings.some((binding) => binding.representationId === 'semantic_768_eg2_trt_rtx_v1'))
        && !bindings.some((binding) => binding.available && binding.representationId === bundle.representationId)) {
        throw new Error(`RECOMMENDATION_BINDING_REPRESENTATION_MISMATCH:${ordinal}`);
      }
      if (candidate.workspaceRevision !== bundle.workspaceRevision) {
        throw new Error(`RECOMMENDATION_BINDING_WORKSPACE_MISMATCH:${ordinal}`);
      }
      // Multi-source coverage semantics:
      // If the active cohort is single-source, candidate must match bundle.sourceRevision.
      // If multi-source, candidates matching subjectRef must match bundle.sourceRevision.
      const isSubjectSource = candidate.sourceRef === bundle.subjectRef || candidate.packetKey === bundle.subjectRef;
      if ((isSingleSourceActiveCohort || isSubjectSource) && candidate.sourceRevision !== bundle.sourceRevision) {
        throw new Error(`RECOMMENDATION_BINDING_SOURCE_REVISION_MISMATCH:${ordinal}`);
      }
    }
  }
  return bundle;
}

export interface RecommendationBindingReceiptV1 {
  schema: 'atlas.recommendation-binding-receipt.v1';
  status: 'VERIFIED';
  bundleChecksum: string;
  requestId: string;
  coveredOrdinals: readonly number[];
  verifiedAt: string;
}

export interface SearchRuntimeTopKExecutionResultV1 {
  schema: 'atlas.search-runtime-topk-execution-result.v1';
  execution: TopKExecutionV1;
  verification: TopKVerificationV1;
  recommendationBinding: RecommendationBindingReceiptV1 | null;
  evidence: {
    qualified: readonly QualifiedEvidenceV1[];
    rejected: readonly RejectedEvidenceV1[];
  };
  contextManifestAdmission: TopKContextAdmissionV1;
  receiptRow: AlgorithmExecutionReceiptRowV1;
  status: 'QUALIFIED_ADMITTED' | 'BLOCKED_EVIDENCE_UNQUALIFIED' | 'BLOCKED_VERIFICATION_FAILED';
  writesPerformed: false;
  canonicalAuthority: false;
}

const DEFAULT_WEIGHTS = [0.5, 0.25, 0.125, 0.0625, 0.03125, 0.015625];

/**
 * Real SearchRuntime Top-K Execution Caller (DOC-ANALYSIS-TABLES-02).
 *
 * Connects SearchRuntime candidates through the canonical 4-candidate tile/GEMM/Top-K path:
 * 1. Adapts candidates into AtlasRankInputV1.
 * 2. Scores candidates via scoreAtlasRankInputWithFeaturesGemm.
 * 3. Runs CPU exact Top-K and builds TopKExecutionV1.
 * 4. Replays independent verification via verifyTopKExecutionReceiptV1.
 * 5. Resolves exact UTF-8 source byte spans through SourceFetchPortV1.
 * 6. Evaluates ContextManifest admission via admitTopKEvidenceToContextManifestV1.
 * 7. Prepares AlgorithmExecutionReceiptRowV1 for persistence without performing direct DB writes.
 */
export function executeSearchRuntimeTopKV1(
  params: SearchRuntimeTopKCallerInputV1,
): SearchRuntimeTopKExecutionResultV1 {
  const requiredRevisions = {
    requestId: params.requestId,
    queryDigest: params.queryDigest,
    graphRevision: params.graphRevision,
    taxonomyRevision: params.taxonomyRevision,
    featureSchemaRevision: params.featureSchemaRevision,
    evidenceRevision: params.evidenceRevision,
    producerRevision: params.producerRevision,
    retrievalPolicyRevision: params.retrievalPolicyRevision,
    acePlaybookRevision: params.acePlaybookRevision,
    representationRevision: params.representationRevision,
  };
  for (const [field, value] of Object.entries(requiredRevisions)) {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new Error(`SEARCH_RUNTIME_TOPK_REQUIRED_REVISION:${field}`);
    }
  }
  if (!Number.isSafeInteger(params.tokenBudget) || params.tokenBudget <= 0) {
    throw new Error('SEARCH_RUNTIME_TOPK_INVALID_TOKEN_BUDGET');
  }
  if (!['COMPLETED', 'NOT_COMPLETED', 'UNKNOWN'].includes(params.graphifyLifecycle)) {
    throw new Error('SEARCH_RUNTIME_TOPK_GRAPHIFY_LIFECYCLE_REQUIRED');
  }

  const k = params.k ?? 10;
  const graphifyLifecycle = params.graphifyLifecycle;
  const queryDigest = params.queryDigest;
  const graphRevision = params.graphRevision;
  const taxonomyRevision = params.taxonomyRevision;
  const featureSchemaRevision = params.featureSchemaRevision;
  const evidenceRevision = params.evidenceRevision;
  const producerRevision = params.producerRevision;
  const tokenBudget = params.tokenBudget;
  const retrievalPolicyRevision = params.retrievalPolicyRevision;
  const acePlaybookRevision = params.acePlaybookRevision;
  const representationRevision = params.representationRevision;

  const ordinals = params.candidateOrdinals ?? params.ordinalMap.candidates.map((c) => c.candidateOrdinal);

  // Rebuild the physical buffers from the admitted logical snapshot. A matching
  // declared checksum alone cannot bind separately supplied values and masks.
  const reboundColumnar = materializeCandidateFeatureColumnar({
    snapshot: params.snapshot,
    producerRevision: params.columnar.producerRevision,
  });
  if (canonicalSha256V1(reboundColumnar) !== canonicalSha256V1(params.columnar)) {
    throw new Error('SEARCH_RUNTIME_TOPK_COLUMNAR_SNAPSHOT_MISMATCH');
  }

  // Fail-closed binding of received recommendation evidence, before any scoring or source fetch.
  let recommendationBinding: RecommendationBindingReceiptV1 | null = null;
  if (params.recommendationEvidence != null) {
    const bound = bindRecommendationEvidenceToTopKV1({
      requestId: params.requestId,
      graphRevision: params.graphRevision,
      representationRevision: params.representationRevision,
      ordinalMap: params.ordinalMap,
      ordinals,
      recommendationEvidence: params.recommendationEvidence,
    });
    recommendationBinding = {
      schema: 'atlas.recommendation-binding-receipt.v1',
      status: 'VERIFIED',
      bundleChecksum: bound.bundleChecksum,
      requestId: bound.requestId,
      coveredOrdinals: bound.candidateOrdinals,
      verifiedAt: new Date().toISOString(),
    };
  }

  // 1. Adapt candidates into rank input
  const input: AtlasRankInputV1 = buildAtlasRankInputV1({
    queryDigest,
    graphRevision,
    ordinalMap: params.ordinalMap,
    columnar: params.columnar,
    candidateOrdinals: ordinals,
    taxonomyRevision,
    featureSchemaRevision,
    evidenceRevision,
  });

  // Construct canonical linear scoring head
  const headWeightsArray = new Array<number>(CANDIDATE_SCALAR_FEATURES.length).fill(0);
  const activeWeights = params.weights ?? DEFAULT_WEIGHTS;
  TILE_CHANNEL_CANONICAL_INDEX.forEach((featureIdx, channelIdx) => {
    headWeightsArray[featureIdx] = activeWeights[channelIdx] ?? 0;
  });

  const head = {
    headId: `head:sr-topk:${producerRevision}`,
    featureRevision: params.columnar.featureRevision,
    featureCount: CANDIDATE_SCALAR_FEATURES.length,
    headCount: 1,
    weights: [headWeightsArray],
    bias: [params.bias ?? 0.1],
  };

  const validationOptions: ValidateRankInputOptions = {
    ordinalMap: params.ordinalMap,
    expectedWorkspaceRevision: params.ordinalMap.workspaceRevision,
    expectedGraphRevision: graphRevision,
    expectedOrdinalMapRevision: params.ordinalMap.ordinalMapChecksum,
    expectedTaxonomyRevision: taxonomyRevision,
    expectedFeatureSchemaRevision: featureSchemaRevision,
    expectedEvidenceRevision: evidenceRevision,
  };

  // 2. Score with canonical features GEMM
  const scored: AtlasRankScoringReceiptV1 = scoreAtlasRankInputWithFeaturesGemm({
    input,
    options: validationOptions,
    columnar: params.columnar,
    head,
    producerRevision,
    topK: k,
  });

  // 3. Build deterministic CPU exact Top-K execution receipt
  const startHrTime = process.hrtime.bigint();
  const execution: TopKExecutionV1 = buildTopKExecutionV1({
    requestId: params.requestId,
    input,
    scored,
    ordinalMap: params.ordinalMap,
    k,
  });
  const timing: TopKTimingV1 = { durationNs: (process.hrtime.bigint() - startHrTime).toString() };

  // 4. Format receipt row (plumbing recommendationBinding into the persisted manifest)
  const receiptRow: AlgorithmExecutionReceiptRowV1 = toAlgorithmExecutionReceiptRowV1(
    execution,
    timing,
    recommendationBinding,
  );

  // 5. Independently replay and verify execution from the receipt row
  const verification: TopKVerificationV1 = verifyTopKExecutionReceiptV1({
    row: receiptRow,
    ordinalMap: params.ordinalMap,
    columnar: params.columnar,
    head,
    options: validationOptions,
    producerRevision,
    queryDigest,
  });

  // 6. Fetch and qualify live source byte spans
  const { qualified, rejected } = resolveTopKEvidenceV1({
    ordinalMap: params.ordinalMap,
    selected: execution.selected,
    port: params.sourceFetchPort,
    maxItems: k,
  });

  // 7. Connect to ContextManifest admission
  const contextManifestAdmission: TopKContextAdmissionV1 = admitTopKEvidenceToContextManifestV1({
    promptBinding: params.promptBinding,
    execution,
    verification,
    snapshot: params.snapshot,
    qualified,
    requestId: params.requestId,
    tokenBudget,
    retrievalPolicyRevision,
    acePlaybookRevision,
    representationRevision,
    graphRevision,
    graphifyLifecycle,
  });

  let status: SearchRuntimeTopKExecutionResultV1['status'] = 'BLOCKED_EVIDENCE_UNQUALIFIED';
  if (verification.status !== 'VERIFIED_PASS') {
    status = 'BLOCKED_VERIFICATION_FAILED';
  } else if (contextManifestAdmission.status === 'ADMITTED') {
    status = 'QUALIFIED_ADMITTED';
  }

  return {
    schema: 'atlas.search-runtime-topk-execution-result.v1',
    execution,
    verification,
    recommendationBinding,
    evidence: {
      qualified,
      rejected,
    },
    contextManifestAdmission,
    receiptRow,
    status,
    writesPerformed: false,
    canonicalAuthority: false,
  };
}
