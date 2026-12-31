/**
 * Unified Retrieval Runtime — Single Orchestrator for All Search Operations
 *
 * Three-world architecture owner:
 *   OFFLINE: AST → chunks → summaries → embeddings → graph → Postgres/Qdrant/Neo4j
 *   HOT PATH: query → retrieve → fuse (RRF) → rerank (XGBoost) → render (Mixedbread) → Gemma4
 *   PROMOTION: accepted answer → evaluation → persistence → future retrieval
 *
 * Core principle: Nothing else queries Qdrant, reranks, or calls Mixedbread.
 * All search flows through search() → retrieve() → qualified graph fanout → fuse() → rerank() → promote() → return
 */

import { z } from 'zod';
import { createHash, randomUUID } from 'node:crypto';
import { buildRankedListIdentityV1 } from './ranked-list-identity-v1.js';
import type { FeatureEnvelope } from './feature-envelope.js';
import type { ScorerOptions } from './candidate-scorer.js';
import type { PostProcessConfig } from './post-process-reranker.js';
import type { LaneCandidate, Retriever, Reranker } from './lane-contracts.js';
import { ENV } from '../env.server.js';
import { SearchMetadataFilterSchema, type SearchMetadataFilter } from './search-contract.js';
import type { HydrationProofContext, HydrationProofSummary, HydratedCandidatesWithProof } from './hydrate-candidates.js';
import { buildPolicyStateFromRerankSignals } from '../analysis/hmm-policy-bridge.js';
import { buildPolicyStateVector } from '../atlas/policy/policy-state.js';
import { budgetFor } from '../atlas/policy/execution-budget.js';
import { routePolicy } from '../atlas/policy/policy-router.js';
import { bindXgboostScoreRowsForBundleV1, type BoundXgboostScoreRowsV1 } from '../atlas/classification/xgboost-score-rows-v1.js';
import type { ServerFeatureBundleV1 } from '../atlas/features/server-feature-bundle-v1.js';
import { appendSearchRuntimeTrainingRow, hasNonPlaceholderPolicyTrainingRevisions } from '../atlas/policy/policy-training.js';
import { CANONICAL_EMBEDDING_DIMENSION } from '../vector/embedding-dimension-guard.js';
import { normalizeRetrievalLane } from './retrieval-lane-aliases.js';
import { extractTopKPaginated } from './topk-paginator.js';
const EMBEDDING_HEALTH_CACHE_MS = 60_000;
const EG2_STORED_RTX_REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';

function isExplicitEg2RepresentationId(representationId: string | null | undefined): boolean {
  return representationId === EG2_STORED_RTX_REPRESENTATION_ID ||
    (representationId?.startsWith('embeddinggemma2') ?? false);
}

let embeddingHealthCache:
  | {
      checkedAt: number;
      healthy: boolean;
    }
  | null = null;

async function isEmbeddingHealthy(signal?: AbortSignal): Promise<boolean> {
  signal?.throwIfAborted();
  const cached = embeddingHealthCache;
  if (cached && Date.now() - cached.checkedAt < EMBEDDING_HEALTH_CACHE_MS) {
    return cached.healthy;
  }

  try {
    const res = await fetch(`${ENV.OLLAMA_BASE_URL}/api/tags`, {
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(1500)])
        : AbortSignal.timeout(1500),
    });
    const healthy = res.ok;
    embeddingHealthCache = {
      checkedAt: Date.now(),
      healthy,
    };
    return healthy;
  } catch {
    if (signal?.aborted) throw signal.reason ?? new Error('REQUEST_CANCELLED');
    embeddingHealthCache = {
      checkedAt: Date.now(),
      healthy: false,
    };
    return false;
  }
}

/**
 * Startup assertion: verify the active Qdrant collection exists AND has the correct
 * vector dimension for its lane contract on the 'content' named vector.
 *
 * Warnings (non-fatal):
 *  - Collection missing → dense retrieval will return empty results
 *  - Wrong dimension → silently wrong scores; must run re-index
 *  - 'content' named vector absent → adapter will fail at query time
 */
async function validateQdrantDimensions(): Promise<void> {
  try {
    const {
      CODEBASE_QDRANT_COLLECTION_PRIORITY,
      resolvePreferredCodebaseCollection,
    } = await import('$lib/server/config/vector-config.js');
    const { getVectorLaneByCollection } = await import('../vector/lane-registry.js');
    const { getQdrantManager } = await import('$lib/server/vector/qdrant-manager.js');
    const qdrant = getQdrantManager();

    let activeCollection: string | null = null;

    const collectionsResult = await qdrant.getCollections().catch(() => null);
    if (!collectionsResult) {
      console.warn('[search-runtime] Qdrant dimension validation skipped: getCollections() failed.');
      return;
    }

    const existingNames = new Set<string>(
      (collectionsResult.collections ?? []).map((c: { name: string }) => String(c.name))
    );

    const resolvedCollection = resolvePreferredCodebaseCollection(existingNames);
    activeCollection = resolvedCollection ? String(resolvedCollection) : null;

    if (!activeCollection) {
      console.warn(
        `[search-runtime] None of ${CODEBASE_QDRANT_COLLECTION_PRIORITY.join(', ')} found in Qdrant. ` +
        'Dense retrieval will return empty results. Run the Qdrant collection reconciliation / rebuild gate.'
      );
      return;
    }

    if (activeCollection !== 'codebase_chunks_768') {
      console.warn(
        `[search-runtime] declared dense collection codebase_chunks_768 is not active. Using ${activeCollection} as fallback.`
      );
    }

    // Fetch collection info and verify 'content' named vector dimension
    const info = await (qdrant as any).client.getCollection(activeCollection).catch(() => null);
    if (!info) {
      console.warn(`[search-runtime] Could not fetch collection info for ${activeCollection}.`);
      return;
    }

    // Qdrant SDK response shape: info.config.params.vectors.<name>.size
    const vectorsConfig: Record<string, unknown> | undefined =
      (info as any)?.config?.params?.vectors ??
      (info as any)?.result?.config?.params?.vectors;

    if (!vectorsConfig || typeof vectorsConfig !== 'object') {
      console.warn(
        `[search-runtime] ${activeCollection}: could not read vectors config from collection info. ` +
        'Dimension validation skipped.'
      );
      return;
    }

    const contentVec = vectorsConfig['content'] as { size?: number } | undefined;
    if (!contentVec) {
      console.warn(
        `[search-runtime] ${activeCollection}: 'content' named vector is absent. ` +
        'Dense retrieval will fail at query time. Re-create the collection with the content vector.'
      );
      return;
    }

    const expectedDim =
      getVectorLaneByCollection(activeCollection)?.dimension ??
      CANONICAL_EMBEDDING_DIMENSION;

    const actualDim = contentVec.size;
    if (actualDim !== expectedDim) {
      console.warn(
        `[search-runtime] ${activeCollection}: 'content' vector has dimension ${actualDim}, ` +
        `expected ${expectedDim}. ` +
        'Search scores will be wrong. Rebuild or reproject the active collection before trusting retrieval.'
      );
    }
    // Dimension matches — no warning needed
  } catch (error) {
    console.warn('[search-runtime] Qdrant collection validation failed:', (error as Error).message);
  }
}

let searchRuntimeValidated = false;

/**
 * Explicit boot hook for runtime validation.
 * Importing this module must remain side-effect free so retrieval entrypoints
 * can load cheaply during SSR and unit tests.
 */
export async function initializeSearchRuntime(): Promise<void> {
  if (searchRuntimeValidated) return;
  searchRuntimeValidated = true;

  try {
    await validateQdrantDimensions();
  } catch (err) {
    console.error('⚠️ Qdrant dimension validation failed:', err);
  }
}

/**
 * Canonical query request shape
 */
export const SearchQuerySchema = z.object({
  text: z.string().min(1).max(1000),
  lexicalExpansion: z.array(z.string().trim().min(1).max(100)).max(32).optional(),
  userId: z.string().min(1).optional(),
  caseId: z.string().optional(),
  workspaceId: z.string().min(1).optional(),
  workspaceRevision: z.string().min(1).optional(),
  sourceRevision: z.string().min(1).optional(),
  representationId: z.string().min(1).optional(),
  representationRevision: z.number().int().positive().optional(),
  topK: z.number().int().min(1).max(100).default(20),
  rerankTier: z.enum(['deep', 'fast']).optional(),
  threshold: z.number().min(0).max(1).optional(),
  filters: SearchMetadataFilterSchema.default({
    includeGenerated: false,
    includeLegacy: false,
  } as any),
  spanContext: z.object({
    traceId: z.string().optional(),
    parentSpanId: z.string().optional(),
  }).optional(),
  xgboostProjectionManifest: z.unknown().optional(),
  xgboostCandidateSourceValues: z.record(z.string(), z.record(z.string(), z.number().nullable().optional())).optional(),
});

export type SearchQuery = z.infer<typeof SearchQuerySchema>;

/**
 * Candidate representation (before reranking)
 */
export interface Candidate {
  id: string;
  packetKey: string;
  packetId?: string | null;
  symbolVersionId?: string | null;
  symbol_version_id?: string | null;
  packet_key?: string | null;
  source_ref?: string | null;
  content_hash?: string | null;
  fallback_id?: string | null;
  sourceRef: string;
  summary: string;
  content: string;
  score: number;
  scoreSource:
    | 'postgres_bm25'
    | 'postgres_fts'
    | 'postgres_trigram'
    | 'qdrant'
    | 'qdrant_768'
    | 'exact_symbol'
    | 'ast_tree'
    | 'schema'
    | 'rg_keyword';
  embeddingLane?: 'dense_768' | 'bm42'; // dense_768 is canonical dense lane
  workspaceId?: string | null;
  workspaceRevision?: string | null;
  sourceRevision?: string | null;
  graphRevision?: string | null;
  graphEvidenceRefs?: string[];
  representationId?: string | null;
  representationRevision?: number | null;
  qdrantPointId?: string | null;
  /** Physical executor that produced this hit; never an additional logical lane. */
  retrievalExecutor?: string | null;
  treeNodeId?: string | null;
  pageRankScore?: number | null;
  stableSymbolId?: string | null;
  functionRegistryEvidence?: FunctionRegistryCandidateEvidenceV1;

  /**
   * Which field `packetKey`/`symbolVersionId` actually resolved from, per
   * `identity-resolution.ts::resolveCanonicalIdentity` — the shared precedence primitive also
   * used by `rrf-integration.ts`. Absent on candidates constructed before this field existed;
   * treat absence the same as `'canonical'` for backward compatibility, never as `'degraded'`.
   *
   * Widened 2026-09-02 (RF-IDENTITY-CALLER-MATRIX-01) to match `identity-resolution.ts`'s 4-way
   * `resolveCanonicalIdentity` status (RF-IDENTITY-SEMANTICS-02). `projection_exact` (content_hash)
   * and `source_group` (source_ref) are deliberately treated identically to `degraded` by every
   * `identityStatus === 'canonical'` check below -- neither is ever promoted to a canonical dedup
   * key. This is a type fix only; no fusion/dedup behavior changed.
   */
  identityStatus?: 'canonical' | 'projection_exact' | 'source_group' | 'degraded';
  identitySource?: 'symbol_version_id' | 'packet_key' | 'content_hash' | 'source_ref' | 'lane_id_fallback';
  /**
   * RF-QDRANT-HYDRATION-02 (2026-09-02): the Postgres-hydrated, `ProjectionRegistryV1`-validated
   * canonical chunk identity for a `semantic_768`/`codebase_chunks_768` dense hit. Populated
   * ONLY when `resolveProjectionsBatch` confirms the Qdrant point's own `postgres_id` payload
   * agrees with its point id (fail-closed -- absent, not guessed, on `PROJECTION_NOT_FOUND` or
   * `CANONICAL_IDENTITY_MISMATCH`). This is observability/evidence only in this step: it is not
   * yet consumed by `resolveCanonicalIdentityV2` or fusion/dedup, which remains on the V1
   * `identityStatus` precedence above. Wiring it into V2-based dedup is a separate, later step.
   */
  canonicalChunkId?: string | null;
  physicalChunkRowId?: string | null;
  contentHashRecipe?: string | null;
  lineageBindingChecksum?: string | null;
  lineageProducerRevision?: string | null;
}

export const FunctionRegistryCandidateEvidenceV1Schema = z.object({
  snapshotChecksum: z.string().regex(/^[a-f0-9]{64}$/i),
  canonicalId: z.string().min(1),
  symbolVersionId: z.string().min(1),
  treeNodeId: z.string().min(1),
  sourceContentHash: z.string().regex(/^[a-f0-9]{64}$/i),
  startByte: z.number().int().nonnegative(),
  endByte: z.number().int().positive(),
  evidenceChecksum: z.string().regex(/^[a-f0-9]{64}$/i),
}).strict().refine((value) => value.endByte > value.startByte, 'Function registry span must be non-empty');

export type FunctionRegistryCandidateEvidenceV1 = z.infer<typeof FunctionRegistryCandidateEvidenceV1Schema>;

export interface FunctionRegistryRetrievalProofV1 {
  status: 'DISABLED' | 'NO_QUALIFIED_CANDIDATES' | 'QUALIFIED_CANDIDATES_PRESENT';
  qualifiedCandidateCount: number;
  qualifiedFinalCandidateCount: number;
  candidates: Array<FunctionRegistryCandidateEvidenceV1 & {
    packetKey: string;
    sourceRef: string;
    sourceRevision: string;
    workspaceRevision: string;
    presentAfterHydration: boolean;
    presentAfterRerank: boolean;
    presentAfterPostProcess: boolean;
    presentInFinalTopK: boolean;
    dropStage: 'NONE' | 'HYDRATION' | 'RERANKER' | 'POST_PROCESS' | 'TOP_K';
    postProcessDecision: { decision: 'KEEP' | 'DROP'; reason: string; detail: string } | null;
  }>;
  contextManifestAdmitted: false;
  canonicalAuthority: false;
  writesSuppressed: boolean;
}

export function functionRegistryEvidenceFromMetadataV1(input: {
  metadata: Record<string, unknown> | undefined;
  packetKey: string;
  symbolVersionId: string | null | undefined;
  treeNodeId: string | null | undefined;
  sourceRevision: string | null | undefined;
}): FunctionRegistryCandidateEvidenceV1 | null {
  const metadata = input.metadata;
  if (!metadata) return null;
  const parsed = FunctionRegistryCandidateEvidenceV1Schema.safeParse({
    snapshotChecksum: metadata['function_registry_snapshot_checksum'],
    canonicalId: metadata['canonical_function_id'],
    symbolVersionId: metadata['symbol_version_id'],
    treeNodeId: metadata['tree_node_id'],
    sourceContentHash: metadata['source_content_hash'],
    startByte: metadata['byte_start'],
    endByte: metadata['byte_end'],
    evidenceChecksum: metadata['evidence_checksum'],
  });
  if (!parsed.success || parsed.data.symbolVersionId !== input.symbolVersionId
    || parsed.data.treeNodeId !== input.treeNodeId
    || !input.packetKey || !input.sourceRevision) return null;
  return parsed.data;
}

export function buildFunctionRegistryRetrievalProofV1(input: {
  enabled: boolean;
  readOnly: boolean;
  candidates: readonly Candidate[];
  hydratedPackets?: readonly FeatureEnvelope[];
  rerankedPackets?: readonly FeatureEnvelope[];
  postProcessedPacketKeys?: readonly string[];
  postProcessDecisions?: readonly import('./post-process-reranker.js').PostProcessDecision[];
  finalPackets: readonly FeatureEnvelope[];
}): FunctionRegistryRetrievalProofV1 {
  const seen = new Set<string>();
  const candidates = input.candidates.flatMap((candidate) => {
    const evidence = candidate.functionRegistryEvidence;
    const sourceRevision = candidate.sourceRevision;
    const workspaceRevision = candidate.workspaceRevision;
    if (!evidence || !sourceRevision || !workspaceRevision || seen.has(evidence.symbolVersionId)) return [];
    seen.add(evidence.symbolVersionId);
    const matchesQualifiedIdentity = (packet: FeatureEnvelope) => {
      return packet.symbol_version_id === evidence.symbolVersionId
        && packet.tree_node_id === evidence.treeNodeId
        && packet.source_revision === sourceRevision
        && packet.workspace_revision === workspaceRevision
        && packet.source_ref === candidate.sourceRef;
    };
    const presentAfterHydration = input.hydratedPackets?.some(matchesQualifiedIdentity) ?? false;
    const presentAfterRerank = input.rerankedPackets?.some(matchesQualifiedIdentity) ?? false;
    const rerankedIdentityKeys = new Set((input.rerankedPackets ?? [])
      .filter(matchesQualifiedIdentity)
      .map((packet) => packet.packet_key ?? packet.chunk_id)
      .filter((key): key is string => typeof key === 'string' && key.length > 0));
    const postProcessedKeys = new Set(input.postProcessedPacketKeys ?? []);
    const presentAfterPostProcess = [...rerankedIdentityKeys].some((key) => postProcessedKeys.has(key));
    const postProcessDecision = [...rerankedIdentityKeys]
      .map((key) => input.postProcessDecisions?.find((decision) => decision.packetKey === key))
      .find((decision) => decision !== undefined) ?? null;
    const presentInFinalTopK = input.finalPackets.some(matchesQualifiedIdentity);
    const dropStage: FunctionRegistryRetrievalProofV1['candidates'][number]['dropStage'] = presentInFinalTopK
      ? 'NONE'
      : !presentAfterHydration ? 'HYDRATION'
        : !presentAfterRerank ? 'RERANKER'
          : !presentAfterPostProcess ? 'POST_PROCESS'
            : 'TOP_K';
    return [{
      ...evidence,
      packetKey: candidate.packetKey,
      sourceRef: candidate.sourceRef,
      sourceRevision,
      workspaceRevision,
      presentAfterHydration,
      presentAfterRerank,
      presentAfterPostProcess,
      presentInFinalTopK,
      dropStage,
      postProcessDecision: postProcessDecision ? {
        decision: postProcessDecision.decision,
        reason: postProcessDecision.reason,
        detail: postProcessDecision.detail,
      } : null,
    }];
  }).sort((left, right) => left.symbolVersionId.localeCompare(right.symbolVersionId));
  const qualifiedCandidateCount = new Set(input.candidates
    .map((candidate) => candidate.functionRegistryEvidence?.symbolVersionId)
    .filter((symbolVersionId): symbolVersionId is string => typeof symbolVersionId === 'string')).size;
  return {
    status: !input.enabled ? 'DISABLED'
      : qualifiedCandidateCount === 0 ? 'NO_QUALIFIED_CANDIDATES'
        : 'QUALIFIED_CANDIDATES_PRESENT',
    qualifiedCandidateCount,
    qualifiedFinalCandidateCount: candidates.filter((candidate) => candidate.presentInFinalTopK).length,
    candidates,
    contextManifestAdmitted: false,
    canonicalAuthority: false,
    writesSuppressed: input.readOnly,
  };
}

/**
 * Fused candidate (after RRF)
 */
export interface FusedCandidate extends Candidate {
  fusionScore: number;
  rankBefore: number;
  contributingLanes?: Candidate['scoreSource'][];
  laneEvidence?: LaneEvidence[];
}

export type LogicalRetrievalLane = 'dense' | 'lexical' | 'exact' | 'ast' | 'schema' | 'rg' | 'bm42';

export interface LaneEvidence {
  lane: LogicalRetrievalLane;
  bestRank: number;
  bestScore: number;
  contributionCount: number;
  supportingHitCount: number;
  supportingBackendIds: string[];
  /** Executor provenance retained for auditability; all entries still count as one lane vote. */
  executorIds: string[];
  contributingSources: Candidate['scoreSource'][];
}

export interface RetrievalProofSummary {
  requestedTopK: number;
  oversampleFactor: number;
  rawQdrantCount: number;
  canonicalJoinedCount: number;
  canonicalJoinMissingCount: number;
  workspaceRejectedCount: number;
  workspaceRevisionRejectedCount: number;
  sourceRevisionRejectedCount: number;
  representationRejectedCount: number;
  representationRevisionRejectedCount: number;
  duplicateSymbolVersionCount: number;
  acceptedUniqueSymbolCount: number;
  semanticLaneCount: number;
  lexicalLaneCount: number;
  graphLaneCount: number;
  pagerankLaneCount: number;
  summaryLaneCount: number;
  graphScoreAttachedCount: number;
  graphScoreMissingCount: number;
  summaryResolvedCount: number;
  summaryStaleRejectedCount: number;
  rrfInputLaneCounts: Record<string, number>;
  rrfOutputCount: number;
  finalContextCount: number;
  validationReasons: Record<string, number>;
  hydrationCandidateResolutions?: HydrationProofSummary['candidateResolutions'];
  laneReceipts?: import('./retrieve-candidates.js').RetrievalLaneReceipt[];
  actorGrantReceipt?: {
    validated: true;
    actorId: string;
    workspaceId: string;
    workspaceRevision: string;
    authorityRef: string;
    allowedSourceRefCount: number;
  };
  nlutStageReceipt?: {
    backend: string;
    evaluatedCount: number;
    rejectedBelowTau: number;
    calibratedTau: number;
    elapsedMs: number;
    eligibleOrdinalsCount: number;
  };
  functionRegistry: FunctionRegistryRetrievalProofV1;
}

export interface GraphCandidateEvidenceV1 {
  packetKey: string;
  sourceRef: string;
  sourceRevision: string;
  workspaceRevision: string;
  graphRevision: string;
  evidenceRefs: string[];
}

export function buildGraphCandidateEvidenceV1(
  rawCandidates: readonly Candidate[],
  finalPackets: readonly FeatureEnvelope[],
): GraphCandidateEvidenceV1[] {
  const finalByPacket = new Map(finalPackets
    .filter((packet) => typeof packet.packet_key === 'string' && packet.packet_key.length > 0)
    .map((packet) => [packet.packet_key!, packet]));
  const evidenceByPacket = new Map<string, GraphCandidateEvidenceV1>();
  for (const candidate of rawCandidates) {
    if (candidate.graphEvidenceRefs?.length === 0 || !candidate.graphEvidenceRefs) continue;
    const packet = finalByPacket.get(candidate.packetKey);
    if (!packet
      || packet.source_ref !== candidate.sourceRef
      || packet.source_revision !== candidate.sourceRevision
      || packet.workspace_revision !== candidate.workspaceRevision
      || packet.graph_revision !== candidate.graphRevision
      || !candidate.sourceRevision
      || !candidate.workspaceRevision
      || !candidate.graphRevision) continue;
    const existing = evidenceByPacket.get(candidate.packetKey) ?? {
      packetKey: candidate.packetKey,
      sourceRef: candidate.sourceRef,
      sourceRevision: candidate.sourceRevision,
      workspaceRevision: candidate.workspaceRevision,
      graphRevision: candidate.graphRevision,
      evidenceRefs: [],
    };
    existing.evidenceRefs = [...new Set([...existing.evidenceRefs, ...candidate.graphEvidenceRefs])].sort();
    evidenceByPacket.set(candidate.packetKey, existing);
  }
  return [...evidenceByPacket.values()].sort((left, right) => left.packetKey.localeCompare(right.packetKey));
}

/**
 * Final result (after reranking + rendering)
 */
export interface SearchResult {
  packets: FeatureEnvelope[];
  /** Canonical candidates from the raw dense lane, selected before cross-lane fusion. */
  denseSeedPacketKeys?: string[];
  proof?: RetrievalProofSummary;
  metadata: {
    query: string;
    queryEmbedding?: number[];
    candidatesRetrieved: number;
    candidatesFused: number;
    candidatesScored: number;
    candidatesReranked: number;
    candidatesPostProcessed: number;
    durationMs: number;
    stages: {
      retrieve: number;
      fuse: number;
      score: number;
      hydrate: number;
      rerank: number;
      postProcess: number;
      promote?: number;
    };
  };
  provenance: {
    retrievalSources: Array<'postgres_bm25' | 'postgres_fts' | 'postgres_trigram' | 'qdrant' | 'qdrant_768' | 'exact_symbol' | 'ast_tree' | 'rg_keyword'>;
    fusionMethod: 'rrf';
    rerankModel: string;
    rerankerUsed: boolean;
    promotionAttempted?: boolean;
    /**
     * KAG hypergraph neighbor evidence (openspec/changes/parent-atlas-ace-rlm-bitfrost-integration,
     * KAG-01/KAG-02/KAG-06), informational evidence about final packets.
     * Qualified packet-incidence neighbors can separately enter candidates
     * before fusion through `expandGraphCandidates()`. Populated by
     * `lookupHypergraphNeighbors()` (below) via
     * `kag-hypergraph-reader-v1.ts::readKagHypergraphNeighborsStrictV1()`, which
     * reads real `atlas_ontology_linked_tuples`/`atlas_hyperedges` rows and
     * runs them through `kag-mutual-index-v1.ts::buildKagMutualIndexV1()`.
     *
     * Still commonly `undefined` in practice: both source tables are
     * near-empty in production as of KAG-06 (only proven with fixture rows
     * that were deleted after verification), and the field is only emitted
     * when a canonicalId actually has ≥1 matching hyperedge. Fail-open by
     * construction — a DB error or empty match set omits the field rather
     * than throwing.
     */
    hypergraphNeighbors?: Array<{ canonicalId: string; hyperedgeIds: string[] }>;
    hypergraphGraphRevision?: string;
    graphCandidateEvidence?: GraphCandidateEvidenceV1[];
    /**
     * True when this SearchRuntime instance was constructed with
   * `readOnly: true` (see `SearchRuntimeConfig.readOnly`) — i.e. this call
   * performed no promotion-outbox, recommendation-ledger, policy-training,
   * rerank-cache, or XGBoost shadow-receipt writes. Absent/false means the
   * normal production write path ran.
     * Added for ACE-FEATURE-SOURCE-OWNER-01 / the SearchRuntime zero-write
     * boundary gate: a proof/canary script can assert on this field instead
     * of having to infer "no writes happened" from timing or DB state.
     */
    readOnly?: boolean;
  };
  promotion?: {
    status: 'success' | 'partial' | 'skipped' | 'failed';
    recordsPromoted: number;
    stages: Array<{
      name: string;
      committed: number;
      failed: number;
    }>;
  };
}

/**
 * Dependency-injection config for SearchRuntime.
 * When `retrievers` is omitted the runtime falls back to `retrieveAllCandidates()`
 * (production default). Tests inject fakes via `retrievers` to avoid touching
 * Qdrant/Postgres/Redis.
 */
export interface SearchRuntimeConfig {
  /** Server-owned source of independently verified Go AST packets and canonical byte readbacks. */
  semanticAstSource?: (input: {
    query: string; runId: string;
    grant: import('../atlas/execution/verified-context-service-v1.js').VerifiedContextWorkspaceScopeV1;
    sourceRevisionByRef: Readonly<Record<string, string>>; signal?: AbortSignal;
  }) => Promise<{ packets: ReturnType<typeof import('../atlas/retrieval/go-semantic-ast-receipt-v1.js').verifyGoSemanticAstReceiptV1>['packets'];
    bindings: readonly import('../atlas/retrieval/go-semantic-ast-candidates-v1.js').SemanticAstCanonicalBindingV1[] } | null>;
  /** Server-owned resolver and projection. Query payloads cannot authorize scoring. */
  xgboostFeatureSource?: {
    manifest: unknown;
    resolve: (input: {
      requestId: string;
      actorId: string;
      workspaceId: string;
      workspaceRevision: string;
      readOnly: boolean;
      candidates: readonly FeatureEnvelope[];
    }) => Promise<ServerFeatureBundleV1 | null>;
  };
  userId?: string;
  caseId?: string;
  /** Injected retrieval adapters. When absent, production singletons are used. */
  retrievers?: Retriever[];
  /** Optional, read-only, revision-qualified function discovery supplement. */
  functionRegistry?: {
    enabled: boolean;
    repoRoot: string;
    maxCandidates?: number;
  };
  /** Injected reranker. When absent, `rerankCanonicalFeatureEnvelopes` is used. */
  reranker?: Reranker;
  /** Options for Stage 3b: candidate scorer. */
  scorerOptions?: ScorerOptions;
  /** Options for Stage 4b: post-process reranker (freshness, dislike, diversity). */
  postProcessConfig?: Partial<PostProcessConfig>;
  /**
   * Per-query freshness map: packetKey → last updated Date.
   * Typically populated from atlas_packets.updated_at during hydration.
   */
  updatedAtMap?: ReadonlyMap<string, Date>;
  /**
   * Per-session disliked packet keys (from user feedback / recommendation ledger).
   * Passed here so post-process doesn't need a DB call.
   */
  dislikedPacketKeys?: ReadonlySet<string>;
  /**
   * When true, `search()` skips known write side effects entirely -- not
   * just their errors: promotion-outbox enqueue, recommendation-ledger
   * exposure logging, policy-training JSONL export, rerank-cache reads / writes
   * (which may delete invalid entries), and XGBoost shadow-receipt writes.
   * Retrieval, fusion, hydration, and baseline/shadow ranking remain enabled;
   * shadow receipts are suppressed. Active learned reranking remains governed
   * by the configured reranker mode.
   *
   * Added for the SearchRuntime zero-write read-only execution boundary gate
   * (ACE-FEATURE-SOURCE-OWNER-01 finding, parent-atlas-retrieval-lineage-dag-convergence
   * tasks.md 2026-09-04): a live proof/canary needed to call the real
   * `SearchRuntime.search()` without side effects and previously could not.
   * Defaults to false/undefined -- every existing production call site is
   * unaffected unless it explicitly opts in.
   */
  readOnly?: boolean;
  /** Restrict a read-only replay to the lexical executor. */
  lexicalOnly?: boolean;
}

function applySearchMetadataFilter(
  candidates: Candidate[],
  filters?: SearchMetadataFilter
): Candidate[] {
  if (!filters) return candidates;

  return candidates.filter((candidate) => {
    if (filters.sourceRefs?.length && !filters.sourceRefs.includes(candidate.sourceRef)) {
      return false;
    }

    if (filters.pathPrefixes?.length && !filters.pathPrefixes.some((prefix) => candidate.sourceRef.startsWith(prefix))) {
      return false;
    }

    return true;
  });
}

/** Stage timings extended with scorer and post-process steps. */
interface StageTiming {
  retrieve: number;
  fuse: number;
  score: number;
  hydrate: number;
  rerank: number;
  postProcess: number;
  promote?: number;
}

/**
 * Single entry point for all retrieval operations
 */
export class SearchRuntime {
  private semanticAstSource?: SearchRuntimeConfig['semanticAstSource'];
  private xgboostFeatureSource?: SearchRuntimeConfig['xgboostFeatureSource'];
  private userId?: string;
  private caseId?: string;
  private injectedRetrievers?: Retriever[];
  private functionRegistry?: SearchRuntimeConfig['functionRegistry'];
  private injectedReranker?: Reranker;
  private scorerOptions?: ScorerOptions;
  private postProcessConfig?: Partial<PostProcessConfig>;
  private updatedAtMap: ReadonlyMap<string, Date>;
  private dislikedPacketKeys: ReadonlySet<string>;
  private readOnly: boolean;
  private lexicalOnly: boolean;

  constructor(config: SearchRuntimeConfig) {
    this.semanticAstSource = config.semanticAstSource;
    this.xgboostFeatureSource = config.xgboostFeatureSource;
    this.userId = config.userId;
    this.caseId = config.caseId;
    this.injectedRetrievers = config.retrievers;
    this.functionRegistry = config.functionRegistry?.enabled ? config.functionRegistry : undefined;
    this.injectedReranker = config.reranker;
    this.scorerOptions = config.scorerOptions;
    this.postProcessConfig = config.postProcessConfig;
    this.updatedAtMap = config.updatedAtMap ?? new Map();
    this.dislikedPacketKeys = config.dislikedPacketKeys
      ? new Set(config.dislikedPacketKeys)
      : new Set();
    this.readOnly = config.readOnly ?? false;
    this.lexicalOnly = config.lexicalOnly ?? false;
    if (this.lexicalOnly && !this.readOnly) throw new Error('LEXICAL_ONLY_REQUIRES_READ_ONLY');
    if (this.lexicalOnly && (config.retrievers?.length || this.functionRegistry)) {
      throw new Error('LEXICAL_ONLY_REQUIRES_DEFAULT_LEXICAL_OWNER');
    }
  }

  /**
   * Unified search entrypoint
   * Orchestrates: query → retrieve → fuse → rerank → render → return
   */
  async search(
    queryInput: SearchQuery,
    executionContext: {
      signal?: AbortSignal;
      runId?: string;
      taskId?: string;
      embeddingModelId?: string;
      embeddingModelRevision?: string;
      goQueryEncoder?: import('../atlas/retrieval/go-retrieval-retriever.js').GoRetrievalRequestContext['queryEncoder'];
      expectedQueryVectorSha256?: string;
      /** Exact source revisions for a multi-source, task-scoped retrieval. */
      sourceRevisionByRef?: Readonly<Record<string, string>>;
      actorGrant?: import('../atlas/execution/verified-context-service-v1.js').VerifiedContextWorkspaceScopeV1 & {
        expiresAt?: string;
        revoked?: boolean;
      };
      requireActorGrant?: boolean;
      /** Supplied by the qualified workspace projection and current authorization owners. */
      goOrdinalReadScope?: {
        fence: import('../atlas/retrieval/go-ordinal-read-fence-v1.js').GoOrdinalReadFenceV1;
        receiptPacketKey: string;
        receiptPacketRevision: string;
      };
      nativeDenseTopK?: {
        queryVector: Float32Array;
        corpusMatrix: Float32Array;
        dim: number;
        lutBytes: Uint8Array;
        allowedBytes: Uint8Array;
        cosineFloorTau?: number;
      };
    } = {},
  ): Promise<SearchResult> {
    const startTime = Date.now();
    const runId = executionContext.runId?.trim() || randomUUID();
    const stageTiming: StageTiming = {
      retrieve: 0,
      fuse: 0,
      score: 0,
      hydrate: 0,
      rerank: 0,
      postProcess: 0,
    };

    try {
      executionContext.signal?.throwIfAborted();
      // Validate query
      const query = SearchQuerySchema.parse(queryInput);
      let validatedGrant: (import('../atlas/execution/verified-context-service-v1.js').VerifiedContextWorkspaceScopeV1 & { expiresAt?: string; revoked?: boolean }) | undefined;
      if (executionContext.requireActorGrant || executionContext.actorGrant !== undefined) {
        if (!executionContext.actorGrant) {
          throw new Error('ACTOR_GRANT_REQUIRED');
        }
        if (executionContext.actorGrant.revoked === true) {
          throw new Error('ACTOR_GRANT_REVOKED');
        }
        if (executionContext.actorGrant.expiresAt) {
          const expMs = Date.parse(executionContext.actorGrant.expiresAt);
          if (!Number.isFinite(expMs) || expMs <= Date.now()) {
            throw new Error('ACTOR_GRANT_EXPIRED');
          }
        }
        const { VerifiedContextWorkspaceScopeV1Schema } = await import('../atlas/execution/verified-context-service-v1.js');
        const { expiresAt: _exp, revoked: _rev, ...scopeFields } = executionContext.actorGrant;
        const parsedGrant = VerifiedContextWorkspaceScopeV1Schema.safeParse(scopeFields);
        if (!parsedGrant.success) {
          throw new Error('ACTOR_GRANT_INVALID');
        }
        if (this.userId && parsedGrant.data.actorId !== this.userId) {
          throw new Error('ACTOR_GRANT_ACTOR_MISMATCH');
        }
        if (query.workspaceId && parsedGrant.data.workspaceId !== query.workspaceId) {
          throw new Error('ACTOR_GRANT_WORKSPACE_MISMATCH');
        }
        if (query.workspaceRevision && parsedGrant.data.workspaceRevision !== query.workspaceRevision) {
          throw new Error('ACTOR_GRANT_REVISION_MISMATCH');
        }
        validatedGrant = parsedGrant.data;
      }
      const explicitEg2 = isExplicitEg2RepresentationId(query.representationId);
      if (explicitEg2 && (!validatedGrant || !this.userId)) {
        throw new Error('ACTOR_GRANT_REQUIRED');
      }
      // Explicit EG2 requests deliberately skip the legacy Ollama health probe
      // and legacy vector lanes, but they still use the normal fusion/rerank
      // pipeline. Keep legacy embedder availability separate from path selection.
      if (this.lexicalOnly && explicitEg2) throw new Error('LEXICAL_ONLY_REPRESENTATION_CONFLICT');
      const legacyEmbeddingHealthy = explicitEg2 || this.lexicalOnly ? false : await isEmbeddingHealthy(executionContext.signal);
      const actorGrantReceipt = validatedGrant
        ? {
            validated: true as const,
            actorId: validatedGrant.actorId,
            workspaceId: validatedGrant.workspaceId,
            workspaceRevision: validatedGrant.workspaceRevision,
            authorityRef: validatedGrant.authorityRef,
            allowedSourceRefCount: validatedGrant.allowedSourceRefs.length,
          }
        : undefined;
      const proofContext = {
        workspaceId: query.workspaceId ?? null,
        workspaceRevision: query.workspaceRevision ?? null,
        sourceRevision: query.sourceRevision ?? null,
        representationId: query.representationId ?? null,
        representationRevision: query.representationRevision ?? null,
        ...(validatedGrant ? { repositorySourceBindings: validatedGrant.repositorySourceBindings ?? [] } : {}),
      };

      // Stage 1: Retrieve candidates from multiple sources
      const retrieveStart = Date.now();
      const goWorkspaceId = validatedGrant?.workspaceId ?? query.workspaceId;
      const goWorkspaceRevision = validatedGrant?.workspaceRevision ?? query.workspaceRevision;
      const goAllowedSources = validatedGrant?.allowedSourceRefs.filter((ref) =>
        (!query.filters.sourceRefs?.length || query.filters.sourceRefs.includes(ref)) &&
        (!query.filters.pathPrefixes?.length || query.filters.pathPrefixes.some((prefix) => ref.startsWith(prefix))));
      const sourceRevisionByRef = executionContext.sourceRevisionByRef
        ? Object.fromEntries(Object.entries(executionContext.sourceRevisionByRef).filter(([ref]) => goAllowedSources?.includes(ref)))
        : query.sourceRevision && goAllowedSources?.length
          ? Object.fromEntries(goAllowedSources.map((ref) => [ref, query.sourceRevision!]))
          : undefined;
      const sourceRevisionValues = sourceRevisionByRef ? [...new Set(Object.values(sourceRevisionByRef))] : [];
      const sourceRevision = sourceRevisionValues.length === 1 ? sourceRevisionValues[0] : undefined;
      const sourceRevisionMapComplete = Boolean(goAllowedSources?.length && sourceRevisionByRef &&
        Object.keys(sourceRevisionByRef).length === goAllowedSources.length &&
        goAllowedSources.every((ref) => /^sha256:[a-f0-9]{64}$/.test(sourceRevisionByRef[ref] ?? '')));
      const goRetrievalContext = this.userId && validatedGrant && goAllowedSources?.length && executionContext.taskId?.trim() && goWorkspaceId && goWorkspaceRevision &&
        sourceRevisionMapComplete && query.representationId && query.representationRevision &&
        executionContext.embeddingModelId && executionContext.embeddingModelRevision
        ? {
            requestId: `${runId}:go-retrieval`,
            taskId: executionContext.taskId,
            runId,
            workspaceId: goWorkspaceId,
            workspaceRevision: goWorkspaceRevision,
            ...(sourceRevision ? { sourceRevision } : {}),
            sourceRevisionByRef,
            representationId: query.representationId,
            representationRevision: query.representationRevision,
            embeddingModelId: executionContext.embeddingModelId,
            embeddingModelRevision: executionContext.embeddingModelRevision,
            allowedSourceRefs: goAllowedSources,
            ...(executionContext.goOrdinalReadScope ? {
              ordinalFence: executionContext.goOrdinalReadScope.fence,
              receiptPacketKey: executionContext.goOrdinalReadScope.receiptPacketKey,
              receiptPacketRevision: executionContext.goOrdinalReadScope.receiptPacketRevision,
            } : {}),
          }
        : undefined;
      let goProjectionBinding: { projectionRevision: string; representationIdentityRevision: string } | null = null;
      let goProjectionUnavailableReason: string | undefined;
      if (explicitEg2 && goRetrievalContext) {
        try {
          const { resolveEg2Turbo8ProjectionBindingV1 } = await import('../representations/representation-registry-service.js');
          goProjectionBinding = await resolveEg2Turbo8ProjectionBindingV1(goRetrievalContext);
          if (!goProjectionBinding) goProjectionUnavailableReason = 'EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING';
        } catch {
          goProjectionUnavailableReason = 'EG2_MRL_PROJECTION_REGISTRY_UNAVAILABLE';
        }
        executionContext.signal?.throwIfAborted();
      }
      const { candidates, laneReceipts: rawLaneReceipts } = await this.retrieveCandidatesWithReceipts(query, {
        includeVectorLanes: legacyEmbeddingHealthy,
        ...(this.lexicalOnly
          ? { lexicalOnly: true, includeGoDenseLane: false, vectorLaneSkipReason: 'lexical_only' }
          : explicitEg2
          ? { includeGoDenseLane: true, vectorLaneSkipReason: 'eg2_go_dense_selected' }
          : legacyEmbeddingHealthy ? {} : { vectorLaneUnavailableReason: 'EMBEDDING_SERVICE_UNAVAILABLE' }),
        signal: executionContext.signal,
        ...(validatedGrant ? {
          requireQualifiedLexical: true,
          ...(sourceRevisionMapComplete && goWorkspaceRevision && goAllowedSources && sourceRevisionByRef ? {
            qualifiedLexicalScope: {
              workspaceRevision: goWorkspaceRevision,
              scorer: 'PARADEDB_BM25' as const,
              sourceRevisionByRef: Object.fromEntries(goAllowedSources.map(ref => [ref, sourceRevisionByRef[ref]])),
            },
          } : {}),
        } : {}),
        ...(goProjectionUnavailableReason ? { goProjectionUnavailableReason } : {}),
        ...(goRetrievalContext && (!explicitEg2 || goProjectionBinding)
          ? { goRetrievalContext: { ...goRetrievalContext, ...goProjectionBinding,
              ...(executionContext.goQueryEncoder ? { queryEncoder: executionContext.goQueryEncoder } : {}),
              ...(executionContext.expectedQueryVectorSha256 ? { expectedQueryVectorSha256: executionContext.expectedQueryVectorSha256 } : {}) } }
          : {}),
      });
      executionContext.signal?.throwIfAborted();
      if (executionContext.expectedQueryVectorSha256) {
        const goReceipt = rawLaneReceipts.find((receipt) => receipt.lane === 'go-retrieval');
        if (!goReceipt || !['ok', 'empty'].includes(goReceipt.status) ||
          !['SUCCESS', 'ZERO_HITS'].includes(goReceipt.executionStatus ?? '') ||
          goReceipt.verifiedQueryVectorSha256 !== executionContext.expectedQueryVectorSha256) {
          throw new Error('VERIFIED_GO_QUERY_VECTOR_BINDING_UNAVAILABLE');
        }
      }
      if (this.semanticAstSource && !this.lexicalOnly && validatedGrant && this.userId && sourceRevisionMapComplete && sourceRevisionByRef) {
        const { materializeGoSemanticAstCandidatesV1 } = await import('../atlas/retrieval/go-semantic-ast-candidates-v1.js');
        const ast = await this.semanticAstSource({ query: query.text, runId, grant: validatedGrant,
          sourceRevisionByRef, signal: executionContext.signal });
        executionContext.signal?.throwIfAborted();
        if (ast) candidates.push(...materializeGoSemanticAstCandidatesV1({ ...ast, grant: validatedGrant,
          workspaceRevision: validatedGrant.workspaceRevision, sourceRevisionByRef }));
      }
      const bindingComplete = Boolean(executionContext.taskId && query.workspaceId && query.workspaceRevision
        && sourceRevisionMapComplete && query.representationId && query.representationRevision);
      const laneReceipts = rawLaneReceipts.map((receipt) => ({
        ...receipt,
        binding: {
          runId,
          taskId: executionContext.taskId?.trim() || null,
          workspaceId: query.workspaceId ?? null,
          workspaceRevision: query.workspaceRevision ?? null,
          sourceRevision: sourceRevision ?? null,
          representationId: query.representationId ?? null,
          representationRevision: query.representationRevision ?? null,
          bindingStatus: bindingComplete ? 'complete' as const : 'incomplete' as const,
          authorizationBindingStatus: validatedGrant ? 'validated_actor_grant' as const : 'not_carried_by_search_runtime' as const,
        },
      }));
      const allowedRefs = validatedGrant ? new Set(validatedGrant.allowedSourceRefs) : null;
      const graphExpandedCandidates = this.lexicalOnly ? [] : await this.expandGraphCandidates(
        allowedRefs ? candidates.filter((candidate) => allowedRefs.has(candidate.sourceRef)) : candidates,
        query,
        validatedGrant?.repositorySourceBindings,
      );
      candidates.push(...graphExpandedCandidates);
      if (allowedRefs) {
        for (let i = candidates.length - 1; i >= 0; i--) {
          if (!allowedRefs.has(candidates[i]!.sourceRef)) {
            candidates.splice(i, 1);
          }
        }
      }
      stageTiming.retrieve = Date.now() - retrieveStart;
      const denseSeedPacketKeys = selectDenseSearchSeedPacketKeys(candidates);

      if (candidates.length === 0) {
        return {
          packets: [],
          metadata: {
            query: query.text,
            candidatesRetrieved: 0,
            candidatesFused: 0,
            candidatesScored: 0,
            candidatesReranked: 0,
            candidatesPostProcessed: 0,
            durationMs: Date.now() - startTime,
            stages: stageTiming,
          },
          proof: this.buildRetrievalProof({
            query,
            rawCandidates: candidates,
            fusedCandidates: [],
            hydrationProof: {
              canonicalJoinedCount: 0,
              canonicalJoinMissingCount: 0,
              workspaceRejectedCount: 0,
              workspaceRevisionRejectedCount: 0,
              sourceRevisionRejectedCount: 0,
              representationRejectedCount: 0,
              representationRevisionRejectedCount: 0,
              graphScoreAttachedCount: 0,
              graphScoreMissingCount: 0,
              summaryResolvedCount: 0,
              summaryStaleRejectedCount: 0,
              validationReasons: {},
              candidateResolutions: [],
            },
            finalPackets: [],
            postProcessedCount: 0,
            rerankedCount: 0,
            laneReceipts,
            actorGrantReceipt,
          }),
          provenance: {
            retrievalSources: [],
            fusionMethod: 'rrf',
            rerankModel: 'none',
            rerankerUsed: false,
            promotionAttempted: false,
            readOnly: this.readOnly,
          },
        };
      }

      // Stage 2: Fuse candidates with RRF
      const fuseStart = Date.now();
      const fused = await this.fuseCandidates(candidates, Boolean(validatedGrant));
      stageTiming.fuse = Date.now() - fuseStart;

      if (!legacyEmbeddingHealthy && !explicitEg2 && !this.lexicalOnly) {
        const fallbackCandidates = (function* () {
          for (const candidate of fused) {
            yield {
              id: getRevisionQualifiedFusionIdentityKey(candidate),
              score: candidate.score,
              candidateOrdinal: (candidate as { candidateOrdinal?: number }).candidateOrdinal,
              data: candidate,
            };
          }
        })();
        const topCandidatesPage = extractTopKPaginated(
          fallbackCandidates,
          { k: query.topK }
        );
        const hydrated = await this.hydrateCandidatesWithProof(
          topCandidatesPage.items.map((item) => {
            const candidate = item.data;
            if (!candidate) throw new Error('TOPK_ITEM_MISSING_DATA');
            return {
            id: candidate.packetKey,
            packetKey: candidate.packetKey,
            symbolVersionId: candidate.symbolVersionId,
            sourceRef: candidate.sourceRef,
            summary: '',
            content: '',
            score: candidate.score,
            scoreSource: candidate.scoreSource,
            fusionScore: candidate.fusionScore,
            rankBefore: candidate.rankBefore,
            qdrantPointId: candidate.qdrantPointId,
            workspaceId: candidate.workspaceId,
            workspaceRevision: candidate.workspaceRevision,
            sourceRevision: candidate.sourceRevision,
            content_hash: candidate.content_hash,
            contentHashRecipe: candidate.contentHashRecipe,
            canonicalChunkId: candidate.canonicalChunkId,
            physicalChunkRowId: candidate.physicalChunkRowId,
            lineageBindingChecksum: candidate.lineageBindingChecksum,
            lineageProducerRevision: candidate.lineageProducerRevision,
            representationId: candidate.representationId,
            representationRevision: candidate.representationRevision,
            treeNodeId: candidate.treeNodeId,
            pageRankScore: candidate.pageRankScore,
            stableSymbolId: candidate.stableSymbolId,
            contributingLanes: candidate.contributingLanes,
            };
          }) as any,
          proofContext,
        );
        const topPackets = hydrated.envelopes;
        const hypergraphNeighborsDegraded = this.lexicalOnly ? undefined : await this.lookupHypergraphNeighbors(topPackets, query.workspaceRevision);
        const graphCandidateEvidence = buildGraphCandidateEvidenceV1(candidates, topPackets);

        return {
          packets: topPackets,
          ...(denseSeedPacketKeys.length > 0 ? { denseSeedPacketKeys } : {}),
          metadata: {
            query: query.text,
            candidatesRetrieved: candidates.length,
            candidatesFused: fused.length,
            candidatesScored: fused.length,
            candidatesReranked: 0,
            candidatesPostProcessed: 0,
            durationMs: Date.now() - startTime,
            stages: {
              ...stageTiming,
              score: 0,
              hydrate: Date.now() - retrieveStart,
              rerank: 0,
              postProcess: 0,
            },
          },
          proof: this.buildRetrievalProof({
            query,
            rawCandidates: candidates,
            fusedCandidates: fused,
            hydrationProof: hydrated.proof,
            finalPackets: topPackets,
            postProcessedCount: topPackets.length,
            rerankedCount: 0,
            laneReceipts,
            actorGrantReceipt,
          }),
          provenance: {
            retrievalSources: this.getRetrievalSources(candidates),
            fusionMethod: 'rrf',
            rerankModel: 'degraded-no-rerank',
            rerankerUsed: false,
            promotionAttempted: false,
            readOnly: this.readOnly,
            ...(hypergraphNeighborsDegraded ? {
              hypergraphNeighbors: hypergraphNeighborsDegraded.neighbors,
              hypergraphGraphRevision: hypergraphNeighborsDegraded.graphRevision,
            } : {}),
            ...(graphCandidateEvidence.length > 0
              ? { graphCandidateEvidence }
              : {}),
          },
        };
      }

      // Stage 3b: Score — deterministic blended score per candidate (pre-hydration)
      // This stage does NOT reorder; it attaches blendedScore for downstream ranking.
      const scoreStart = Date.now();
      const { scoreCandidates } = await import('./candidate-scorer.js');
      let authorityScores = new Map<string, number>();
      const graphRevisions = new Set(fused.map((candidate) => candidate.graphRevision?.trim()).filter(Boolean));
      if (query.workspaceRevision && graphRevisions.size === 1) {
        const graphRevision = [...graphRevisions][0]!;
        const identities = fused.slice(0, 256).flatMap((candidate) => {
          if (
            !candidate.packetKey?.trim()
            || !candidate.sourceRef?.trim()
            || !candidate.sourceRevision?.trim()
            || candidate.workspaceRevision !== query.workspaceRevision
            || candidate.graphRevision !== graphRevision
          ) return [];
          return [{ packetKey: candidate.packetKey, sourceRef: candidate.sourceRef, sourceRevision: candidate.sourceRevision }];
        });
        if (identities.length > 0) {
          try {
            const { fetchAuthorityScores } = await import('./feature-matrix.js');
            authorityScores = await fetchAuthorityScores({ identities, workspaceRevision: query.workspaceRevision, graphRevision });
          } catch (error) {
            console.warn('[search-runtime] snapshot-qualified PageRank unavailable:', (error as Error).message);
          }
        }
      }
      const { resolveAuthorityScore } = await import('./feature-matrix.js');
      const fusedByIdentity = new Map(fused.map(candidate => [getRevisionQualifiedFusionIdentityKey(candidate), candidate]));
      const scoredValues = await scoreCandidates(
        query.text,
        fused.map(c => ({
          packetKey: c.packetKey,
          candidateKey: getRevisionQualifiedFusionIdentityKey(c),
          sourceRef: c.sourceRef,
          fusionScore: c.fusionScore,
          rankBefore: c.rankBefore,
          score: c.score,
          scoreSource: c.scoreSource,
          qdrantPointId: (c as any).qdrantPointId,
          packetId: (c as any).packetId,
          // One canonical snapshot-qualified PageRank input; projection metadata is not mixed in.
          pagerankScore: resolveAuthorityScore(authorityScores, c.packetKey, c.sourceRef),
        })) as any,
        this.scorerOptions,
      );
      const scored = scoredValues.map((candidate) => {
        const source = candidate.candidateKey ? fusedByIdentity.get(candidate.candidateKey) : undefined;
        if (!source) return candidate;
        return {
          ...candidate,
          packetId: source.packetId ?? candidate.packetId,
          symbolVersionId: source.symbolVersionId ?? null,
          treeNodeId: source.treeNodeId ?? null,
          workspaceRevision: source.workspaceRevision ?? null,
          sourceRevision: source.sourceRevision ?? null,
          representationId: source.representationId ?? null,
          representationRevision: source.representationRevision ?? null,
          content_hash: source.content_hash ?? null,
          contentHashRecipe: source.contentHashRecipe ?? null,
          canonicalChunkId: source.canonicalChunkId ?? null,
          physicalChunkRowId: source.physicalChunkRowId ?? null,
          lineageBindingChecksum: source.lineageBindingChecksum ?? null,
          lineageProducerRevision: source.lineageProducerRevision ?? null,
          graphRevision: source.graphRevision ?? null,
          functionRegistryEvidence: source.functionRegistryEvidence,
        };
      });
      stageTiming.score = Date.now() - scoreStart;

      // Extract top-K by blendedScore before hydration via bounded min-heap
      const scoredCandidates = (function* () {
        for (const candidate of scored) {
          yield {
            id: candidate.candidateKey ?? candidate.packetKey,
            score: candidate.blendedScore,
            candidateOrdinal: (candidate as { candidateOrdinal?: number }).candidateOrdinal,
            data: candidate,
          };
        }
      })();
      const topCandidatesPage = extractTopKPaginated(
        scoredCandidates,
        { k: query.topK }
      );

      // Stage 3: Hydrate candidates into feature envelopes (top-K by blended score)
      const hydrateStart = Date.now();
      const hydrated = await this.hydrateCandidatesWithProof(
        topCandidatesPage.items.map((item) => {
          const sc = item.data;
          if (!sc) throw new Error('TOPK_ITEM_MISSING_DATA');
          const scoreCandidate = sc as any;
          return {
            id: sc.packetId ?? sc.packetKey,
            packetKey: sc.packetKey,
            packetId: sc.packetId ?? null,
            symbolVersionId: scoreCandidate.symbolVersionId ?? null,
            sourceRef: sc.sourceRef,
            summary: '',
            content: '',
            score: sc.blendedScore,
            scoreSource: sc.scoreSource as FusedCandidate['scoreSource'],
            fusionScore: sc.fusionScore,
            rankBefore: sc.rankBefore,
            qdrantPointId: scoreCandidate.qdrantPointId,
            workspaceId: scoreCandidate.workspaceId,
            workspaceRevision: scoreCandidate.workspaceRevision,
            sourceRevision: scoreCandidate.sourceRevision,
            content_hash: scoreCandidate.content_hash,
            contentHashRecipe: scoreCandidate.contentHashRecipe,
            canonicalChunkId: scoreCandidate.canonicalChunkId,
            physicalChunkRowId: scoreCandidate.physicalChunkRowId,
            lineageBindingChecksum: scoreCandidate.lineageBindingChecksum,
            lineageProducerRevision: scoreCandidate.lineageProducerRevision,
            representationId: scoreCandidate.representationId,
            representationRevision: scoreCandidate.representationRevision,
            treeNodeId: scoreCandidate.treeNodeId,
            pageRankScore: scoreCandidate.pageRankScore,
            stableSymbolId: scoreCandidate.stableSymbolId,
            contributingLanes: scoreCandidate.contributingLanes ?? [scoreCandidate.scoreSource],
          };
        }) as any,
        proofContext,
      );
      const envelopes = hydrated.envelopes;
      stageTiming.hydrate = Date.now() - hydrateStart;

      // DIAGNOSTIC: hydration boundary — envelope count + typed reject reasons
      console.info('[stage:hydrate] output', {
        inputCount: Math.min(topCandidatesPage.totalCandidates, query.topK),
        envelopeCount: envelopes.length,
        proof: hydrated.proof,
        sampleCandidates: topCandidatesPage.items.slice(0, 3).map((item) => ({
          packetKey: item.data?.packetKey,
          sourceRef: item.data?.sourceRef,
          scoreSource: item.data?.scoreSource,
        })),
      });

      // Stage 3b: Optional native NES-LUT + masked Top-K over dense-compatible envelopes
      let nlutStageReceipt: RetrievalProofSummary['nlutStageReceipt'] | undefined;
      let envelopesForRerank = envelopes;
      if (executionContext.nativeDenseTopK && envelopes.length > 0) {
        const cfg = executionContext.nativeDenseTopK;
        const denseCount = Math.min(envelopes.length, Math.floor(cfg.corpusMatrix.length / cfg.dim), cfg.lutBytes.length);
        if (denseCount > 0) {
          const denseSlice = envelopes.slice(0, denseCount);
          const preservedTail = envelopes.slice(denseCount);
          const nlutOut = await this.scoreHydratedCandidatesWithNlut({
            candidates: denseSlice,
            queryVector: cfg.queryVector,
            corpusMatrix: cfg.corpusMatrix.subarray(0, denseCount * cfg.dim),
            dim: cfg.dim,
            k: Math.min(query.topK, denseCount),
            lutBytes: cfg.lutBytes.subarray(0, denseCount),
            allowedBytes: cfg.allowedBytes,
            cosineFloorTau: cfg.cosineFloorTau,
            expectedWorkspaceId: query.workspaceId,
            expectedRepresentationId: query.representationId,
          });
          nlutStageReceipt = nlutOut.nlutStageReceipt;
          envelopesForRerank = [...nlutOut.ranked, ...preservedTail];
        }
      }

      // Stage 4: Rerank with the canonical executor
      const rerankStart = Date.now();
      const reranked: Array<FeatureEnvelope & { model_version?: string; blended_score?: number }> = this.lexicalOnly
        ? envelopesForRerank.map((envelope) => ({ ...envelope, model_version: 'lexical-only-no-model' }))
        : await this.rerankCandidates(envelopesForRerank, query, runId, validatedGrant);
      stageTiming.rerank = Date.now() - rerankStart;

      // Stage 4b: Post-process — business-rule adjustments (freshness, dislike, diversity)
      // Re-join reranked envelope order with scored candidates to produce ScoredCandidate[]
      const ppStart = Date.now();
      const scoredByKey = new Map(scored.map(s => [s.packetKey, s]));
      const scoredByRowId = new Map(scored.flatMap(s =>
        'physicalChunkRowId' in s && typeof s.physicalChunkRowId === 'string' ? [[s.physicalChunkRowId, s] as const] : []));
      const rerankedAsScored = reranked.map((env, idx) => {
        const key = env.packet_key ?? env.chunk_id ?? '';
        const base = scoredByRowId.get(env.chunk_id) ?? scoredByKey.get(key) ?? {
          packetKey: key,
          sourceRef: env.source_ref ?? '',
          fusionScore: 0,
          rankBefore: idx + 1,
          score: 0,
          scoreSource: 'qdrant_768' as const,
          blendedScore: 0,
          scorerVersion: 'passthrough',
          modelScored: false,
        };
        return {
          ...base,
          hydratedEnvelope: env,
          blendedScore: this.injectedReranker
            ? env.blended_score ?? (reranked.length - idx) / reranked.length
            : base.blendedScore || (reranked.length - idx) / reranked.length,
        };
      });

      const { postProcessCandidates } = await import('./post-process-reranker.js');
      const ppAudit = { requestId: query.text.slice(0, 64), decisions: [] as import('./post-process-reranker.js').PostProcessDecision[] };
      const postProcessed = postProcessCandidates(
        rerankedAsScored,
        {
          ...this.postProcessConfig,
          dislikedPacketKeys: this.dislikedPacketKeys,
        },
        this.updatedAtMap,
        new Map(),
        ppAudit,
      );
      stageTiming.postProcess = Date.now() - ppStart;

      // DIAGNOSTIC: every input candidate must have an auditable KEEP/DROP decision
      {
        const kept = ppAudit.decisions.filter((d) => d.decision === 'KEEP').length;
        const dropped = ppAudit.decisions.filter((d) => d.decision === 'DROP');
        console.info('[stage:postprocess] decisions', {
          input: rerankedAsScored.length,
          output: postProcessed.length,
          explainedDrops: dropped.length,
          unexplainedDrops: rerankedAsScored.length - kept - dropped.length,
          drops: dropped.map((d) => ({ packetKey: d.packetKey, reason: d.reason, detail: d.detail })),
        });
      }

      // Apply post-process ordering back to envelopes
      const finalPackets = postProcessed
        .slice(0, query.topK)
        .map(pp => pp.hydratedEnvelope);

      // Stage 6: Promotion (transactional outbox, non-blocking)
      const promoteStart = Date.now();
      stageTiming.promote = 0;

      if (!this.readOnly) {
        // Queue promotion jobs in outbox table (async, no wait)
        const { recordPromotionIntent } = await import('./promote-results-outbox.js');
        recordPromotionIntent(finalPackets, {
          queryText: query.text,
          userId: this.userId,
        }).then(enqueuedCount => {
          stageTiming.promote = Date.now() - promoteStart;
          console.log(`Promotion queued: ${enqueuedCount} jobs enqueued from ${finalPackets.length} packets`);
        }).catch(error => {
          console.error('Promotion intent recording failed (non-blocking):', error);
        });

        // Log exposure events for the recommendation ledger (fire-and-forget)
        // Must happen after final ranking so positions are accurate.
        const { logExposureEvents, pseudonymizeActor } = await import('./recommendation-events.js');
        logExposureEvents(
          finalPackets.map((pkt, idx) => ({
            packet_key: pkt.packet_key ?? pkt.chunk_id,
            source_ref: pkt.source_ref ?? '',
            position: idx + 1,
          })),
          {
            query_text: query.text,
            session_key: query.spanContext?.traceId,
            actor_key: this.userId ? pseudonymizeActor(this.userId) : undefined,
            ranked_list_id: buildRankedListIdentityV1(runId, finalPackets) ?? undefined,
            model_version: reranked[0]?.model_version,
          },
        );
      }

      const hypergraphNeighbors = this.lexicalOnly ? undefined : await this.lookupHypergraphNeighbors(finalPackets, query.workspaceRevision);
      const graphCandidateEvidence = buildGraphCandidateEvidenceV1(candidates, finalPackets);

      return {
        packets: finalPackets,
        ...(denseSeedPacketKeys.length > 0 ? { denseSeedPacketKeys } : {}),
        metadata: {
          query: query.text,
          candidatesRetrieved: candidates.length,
          candidatesFused: fused.length,
          candidatesScored: scored.length,
          candidatesReranked: this.lexicalOnly ? 0 : reranked.length,
          candidatesPostProcessed: postProcessed.length,
          durationMs: Date.now() - startTime,
          stages: stageTiming,
        },
        proof: this.buildRetrievalProof({
          query,
          rawCandidates: candidates,
          fusedCandidates: fused,
          hydrationProof: hydrated.proof,
          hydratedPackets: envelopes,
          rerankedPackets: reranked,
          postProcessedPacketKeys: postProcessed.map((candidate) => candidate.packetKey),
          postProcessDecisions: ppAudit.decisions,
          finalPackets,
          postProcessedCount: postProcessed.length,
          rerankedCount: this.lexicalOnly ? 0 : reranked.length,
          laneReceipts,
          nlutStageReceipt,
          actorGrantReceipt,
        }),
        provenance: {
          retrievalSources: this.getRetrievalSources(candidates),
          fusionMethod: 'rrf',
          rerankModel: reranked[0]?.model_version ?? 'none',
          rerankerUsed: !this.lexicalOnly && reranked.length > 0 && !reranked.some((packet) => [
            'injected-reranker-invalid-input',
            'injected-reranker-invalid-output',
            'injected-reranker-error-fallback',
          ].includes(packet.model_version ?? '')),
          promotionAttempted: !this.readOnly,
          readOnly: this.readOnly,
          ...(hypergraphNeighbors ? {
            hypergraphNeighbors: hypergraphNeighbors.neighbors,
            hypergraphGraphRevision: hypergraphNeighbors.graphRevision,
          } : {}),
          ...(graphCandidateEvidence.length > 0
            ? { graphCandidateEvidence }
            : {}),
        },
      };
    } catch (error) {
      console.error('Search runtime error:', error);
      throw error;
    }
  }

  /**
   * Stage 1: Retrieve candidates deterministically from multiple sources.
   * When injected retrievers are present (DI / test path), each is called in
   * parallel and their LaneCandidates are projected into the Candidate shape.
   * When no retrievers are injected, falls back to the production singleton path.
   */
  /**
   * Execute native NES-LUT + masked cosine Top-K over canonically hydrated candidates
   * using `runNlutMaskedTopKStageV1` (`tensorrt_bridge.node` when available, scalar fallback otherwise).
   */
  async scoreHydratedCandidatesWithNlut(params: {
    candidates: readonly FeatureEnvelope[];
    queryVector: Float32Array;
    corpusMatrix: Float32Array;
    dim: number;
    k: number;
    lutBytes: Uint8Array;
    allowedBytes: Uint8Array;
    cosineFloorTau?: number;
    expectedWorkspaceId?: string;
    expectedRepresentationId?: string;
  }): Promise<{
    ranked: FeatureEnvelope[];
    nlutStageReceipt: {
      backend: string;
      evaluatedCount: number;
      rejectedBelowTau: number;
      rejectedIneligibleCount: number;
      calibratedTau: number;
      elapsedMs: number;
      eligibleOrdinalsCount: number;
    };
  }> {
    const started = Date.now();
    const { runNlutMaskedTopKStageV1 } = await import('../atlas/execution/nlut-masked-topk-stage-v1.js');
    const n = params.candidates.length;
    if (!params.expectedWorkspaceId?.trim() || !params.expectedRepresentationId?.trim()) {
      throw new Error('NLUT_EXPECTED_SCOPE_AND_REPRESENTATION_REQUIRED');
    }
    if (n === 0) {
      return {
        ranked: [],
        nlutStageReceipt: {
          backend: 'none',
          evaluatedCount: 0,
          rejectedBelowTau: 0,
          rejectedIneligibleCount: 0,
          calibratedTau: params.cosineFloorTau ?? 0.6172,
          elapsedMs: 0,
          eligibleOrdinalsCount: 0,
        },
      };
    }

    const maskedLut = new Uint8Array(params.lutBytes);
    const allowedCodes = new Set(params.allowedBytes);
    if (allowedCodes.size !== params.allowedBytes.length || allowedCodes.size === 0 || allowedCodes.size > 16) {
      throw new Error('NLUT_ALLOWED_CODES_INVALID');
    }
    // Never use 0xff as an ineligible sentinel: callers may legitimately allow that byte value.
    // Pick a code outside the validated allowlist so the native equality mask cannot admit it.
    let ineligibleCode = 0;
    while (ineligibleCode <= 0xff && allowedCodes.has(ineligibleCode)) ineligibleCode++;
    if (ineligibleCode > 0xff) throw new Error('NLUT_INELIGIBLE_CODE_UNAVAILABLE');
    let eligibleOrdinalsCount = 0;
    let rejectedIneligibleCount = 0;
    for (let ordinal = 0; ordinal < n; ordinal++) {
      const c = params.candidates[ordinal]! as FeatureEnvelope & { workspace_id?: string | null; representation_id?: string | null };
      const wsOk = c.workspace_id === params.expectedWorkspaceId;
      const repOk = c.representation_id === params.expectedRepresentationId;
      if (!wsOk || !repOk) {
        maskedLut[ordinal] = ineligibleCode;
      } else if (params.allowedBytes.includes(maskedLut[ordinal]!)) {
        eligibleOrdinalsCount++;
      } else {
        rejectedIneligibleCount++;
      }
      if (!wsOk || !repOk) rejectedIneligibleCount++;
    }

    const outMask = new Uint32Array(Math.ceil(n / 32));
    const outIndices = new Int32Array(params.k);
    const outScores = new Float32Array(params.k);

    const stage = runNlutMaskedTopKStageV1({
      queryVector: params.queryVector,
      corpusMatrix: params.corpusMatrix,
      n,
      dim: params.dim,
      k: params.k,
      lutBytes: maskedLut,
      allowedBytes: params.allowedBytes,
      cosineFloorTau: params.cosineFloorTau,
      outMask,
      outIndices,
      outScores,
    });

    const ranked = stage.hits
      .filter((hit) => hit.index >= 0 && hit.index < n)
      .map((hit) => ({
        ...params.candidates[hit.index]!,
        retrieval_score: hit.score,
      }));

    return {
      ranked,
      nlutStageReceipt: {
        backend: stage.backend,
        evaluatedCount: stage.evaluatedCount,
        rejectedBelowTau: stage.rejectedBelowTau,
        rejectedIneligibleCount,
        calibratedTau: stage.calibratedTau,
        elapsedMs: Date.now() - started,
        eligibleOrdinalsCount,
      },
    };
  }

  private async retrieveCandidatesWithReceipts(
    query: SearchQuery,
    options?: Pick<NonNullable<Parameters<typeof import('./retrieve-candidates.js').retrieveAllCandidatesWithReceipts>[3]>,
      'includeVectorLanes' | 'includeGoDenseLane' | 'lexicalOnly' | 'vectorLaneUnavailableReason' | 'vectorLaneSkipReason' |
      'signal' | 'goRetrievalContext' | 'goProjectionUnavailableReason' | 'qualifiedLexicalScope' | 'requireQualifiedLexical'>
  ): Promise<{ candidates: Candidate[]; laneReceipts: import('./retrieve-candidates.js').RetrievalLaneReceipt[] }> {
    if (!this.injectedRetrievers || this.injectedRetrievers.length === 0) {
      const mod = await import('./retrieve-candidates.js');
      const res = await mod.retrieveAllCandidatesWithReceipts(query.text, query.filters, undefined, {
        ...options,
        lexicalExpansion: query.lexicalExpansion,
        globalTimeoutMs: 8000,
      });
      const baseCandidates = res.candidates;
      const laneReceipts = res.laneReceipts;
      const functionCandidates = await this.retrieveFunctionRegistryCandidates(query);
      const candidatesWithGraphRevision = baseCandidates.map((candidate) => {
        const raw = candidate as Candidate & { graph_revision?: unknown };
        return {
          ...candidate,
          graphRevision: typeof raw.graphRevision === 'string'
            ? raw.graphRevision
            : typeof raw.graph_revision === 'string' ? raw.graph_revision : undefined,
        };
      });
      return {
        candidates: applySearchMetadataFilter([...candidatesWithGraphRevision, ...functionCandidates], query.filters),
        laneReceipts,
      };
    }

    const input = {
      query: query.text,
      limit: query.topK * 5,
      filters: query.filters as Record<string, unknown>,
      ...(query.workspaceRevision ? { workspaceRevision: query.workspaceRevision } : {}),
    };
    const { executeLaneWithDeadline } = await import('./retrieve-candidates.js');
    const globalTimeoutMs = 8000;
    const laneTimeoutMs = 5000;
    const startedAt = Date.now();
    const requestController = new AbortController();
    const abortFromParent = () => requestController.abort(options?.signal?.reason ?? new Error('REQUEST_CANCELLED'));
    if (options?.signal?.aborted) abortFromParent();
    else options?.signal?.addEventListener('abort', abortFromParent, { once: true });
    const globalTimer = setTimeout(
      () => requestController.abort(new Error(`REQUEST_DEADLINE_EXCEEDED:${globalTimeoutMs}ms`)),
      globalTimeoutMs,
    );
    let laneOutcomes: Awaited<ReturnType<typeof executeLaneWithDeadline<LaneCandidate>>>[];
    try {
      laneOutcomes = await Promise.all(this.injectedRetrievers.map((r) => {
        const logicalLane = r.lane === 'dense' ? 'dense'
          : r.lane === 'exact' ? 'exact'
            : r.lane === 'ast' ? 'ast'
              : r.lane === 'rg' ? 'rg'
                : r.lane === 'go-retrieval' ? 'multi'
                  : 'lexical';
        const remainingMs = Math.max(1, globalTimeoutMs - (Date.now() - startedAt));
        const receiptLane = r.lane === 'dense' ? 'qdrant' : r.lane;
        return executeLaneWithDeadline<LaneCandidate>(
          receiptLane,
          logicalLane,
          Math.min(laneTimeoutMs, remainingMs),
          (signal) => r.retrieve({ ...input, signal }),
          { signal: requestController.signal },
        );
      }));
    } finally {
      clearTimeout(globalTimer);
      options?.signal?.removeEventListener('abort', abortFromParent);
    }

    const laneReceipts = laneOutcomes.map((entry) => entry.receipt);
    const stamped = laneOutcomes.flatMap((entry) => entry.candidates).map(lc => ({
      ...lc,
      fusionStage: 'lane' as const,
    }));

    return {
      candidates: applySearchMetadataFilter(stamped.map(lc => ({
      id: lc.qdrantPointId ?? lc.packetId ?? lc.packetKey,
      packetKey: lc.packetKey,
      packetId: lc.packetId ?? null,
      symbolVersionId: lc.symbolVersionId ?? null,
      sourceRef: lc.sourceRef,
      summary: String(lc.metadata?.['summary'] ?? ''),
      content: String(lc.metadata?.['content'] ?? ''),
      score: lc.score ?? 0,
      scoreSource: scoreSourceForInjectedLane(lc),
      workspaceId: typeof lc.workspaceId === 'string' ? lc.workspaceId : undefined,
      workspaceRevision: typeof lc.workspaceRevision === 'string' ? lc.workspaceRevision : undefined,
      sourceRevision: typeof lc.sourceRevision === 'string' ? lc.sourceRevision : undefined,
      canonicalChunkId: lc.canonicalChunkId,
      physicalChunkRowId: lc.physicalChunkRowId,
      content_hash: lc.contentHash ?? undefined,
      contentHashRecipe: lc.contentHashRecipe,
      lineageBindingChecksum: lc.lineageBindingChecksum,
      lineageProducerRevision: lc.lineageProducerRevision,
      graphRevision: typeof lc.metadata?.['graph_revision'] === 'string' ? String(lc.metadata['graph_revision']) : undefined,
      representationId: typeof lc.representationId === 'string' ? lc.representationId : undefined,
      representationRevision: typeof lc.representationRevision === 'number' ? lc.representationRevision : undefined,
      qdrantPointId: typeof lc.qdrantPointId === 'string' ? lc.qdrantPointId : undefined,
      retrievalExecutor: typeof lc.metadata?.['retrieval_executor'] === 'string'
        ? String(lc.metadata['retrieval_executor'])
        : typeof lc.metadata?.['executor'] === 'string'
          ? String(lc.metadata['executor'])
          : lc.lane === 'dense' ? 'qdrant' : lc.lane,
      treeNodeId: typeof lc.metadata?.['tree_node_id'] === 'string' ? String(lc.metadata['tree_node_id']) : undefined,
      pageRankScore: typeof lc.metadata?.['page_rank_score'] === 'number' ? lc.metadata['page_rank_score'] as number : undefined,
      stableSymbolId: typeof lc.metadata?.['stable_symbol_id'] === 'string' ? lc.metadata['stable_symbol_id'] as string : undefined,
      embeddingLane:
        lc.metadata?.['embedding_lane'] === 'dense_768'
          ? 'dense_768'
          : lc.metadata?.['embedding_lane'] === 'bm42'
            ? 'bm42'
            : undefined,
    })), query.filters),
      laneReceipts,
    };
  }

  private async retrieveCandidates(
    query: SearchQuery,
    options?: { includeVectorLanes?: boolean }
  ): Promise<Candidate[]> {
    const res = await this.retrieveCandidatesWithReceipts(query, options);
    return res.candidates;
  }

  private async expandGraphCandidates(candidates: Candidate[], query: SearchQuery,
    repositoryBindings?: readonly { repositoryId: string; sourceRef: string }[]): Promise<Candidate[]> {
    if (!query.workspaceRevision || candidates.length === 0) return [];
    const graphRevisions = new Set(candidates
      .filter((candidate) => candidate.workspaceRevision === query.workspaceRevision)
      .map((candidate) => candidate.graphRevision?.trim())
      .filter((revision): revision is string => Boolean(revision)));
    if (graphRevisions.size !== 1) return [];
    const graphRevision = [...graphRevisions][0]!;
    const seeds = candidates.filter((candidate) =>
      candidate.workspaceRevision === query.workspaceRevision
      && candidate.graphRevision === graphRevision
      && candidate.packetKey?.trim()
      && candidate.sourceRef?.trim()
      && candidate.sourceRevision?.trim());
    if (seeds.length === 0) return [];

    try {
      const { resolvePacketKeyResolutionV2 } = await import('../atlas/identity/packet-identity-resolver.js');
      const resolvedSeeds = await Promise.all(seeds.slice(0, 64).map(async (candidate) => {
        try {
          const identity = await resolvePacketKeyResolutionV2(candidate.packetKey);
          return identity.storagePacketKey === candidate.packetKey ? identity.canonicalPacketKey : null;
        } catch {
          return null;
        }
      }));
      const canonicalIds = [...new Set(resolvedSeeds.filter((key): key is string => Boolean(key)))];
      if (canonicalIds.length === 0) return [];
      const { readKagHypergraphNeighborsStrictV1 } = await import('../atlas/integration/kag-hypergraph-reader-v1.js');
      let receipt: Awaited<ReturnType<typeof readKagHypergraphNeighborsStrictV1>> | undefined;
      try {
        receipt = await readKagHypergraphNeighborsStrictV1(canonicalIds, {
          workspaceRevision: query.workspaceRevision,
          graphRevision,
        });
      } catch (error) {
        console.warn('[search-runtime] packet-incidence fanout unavailable:', (error as Error).message);
      }
      const existingPacketKeys = new Set(candidates.map((candidate) => candidate.packetKey));
      const seedScore = Math.max(...seeds.map((candidate) => candidate.score));
      type QualifiedBinding = {
        canonicalId: string;
        packetKey: string;
        sourceRef: string;
        sourceRevision: string;
        workspaceRevision: string;
        graphRevision: string;
        hyperedgeId?: string;
        graphEvidenceRefs: string[];
      };
      const bindings: QualifiedBinding[] = (receipt?.neighbors ?? [])
        .flatMap((neighbor) => neighbor.candidateBindings ?? [])
        .map((binding) => ({ ...binding, graphEvidenceRefs: [`kag:${binding.hyperedgeId}`] }));
      const expanded: Candidate[] = [];
      try {
        const { executeGraphV2BoundedTraversalV1 } = await import('../atlas/integration/graph-v2-bounded-traversal-v1.js');
        const bindingsByRepo = new Map<string, Set<string>>();
        for (const binding of repositoryBindings ?? []) {
          const refs = bindingsByRepo.get(binding.repositoryId) ?? new Set<string>();
          refs.add(binding.sourceRef);
          bindingsByRepo.set(binding.repositoryId, refs);
        }
        const graphV2Candidates: Awaited<ReturnType<typeof executeGraphV2BoundedTraversalV1>> = [];
        const graphLimit = Math.min(query.topK * 4, 64);
        for (const [repoId, refs] of bindingsByRepo) {
          if (graphV2Candidates.length >= graphLimit) break;
          const scopedSeeds = seeds.filter(candidate => refs.has(candidate.sourceRef));
          if (!scopedSeeds.length) continue;
          const hits = await executeGraphV2BoundedTraversalV1({
          repoId,
          seeds: scopedSeeds.map((candidate) => ({
            packetKey: candidate.packetKey,
            sourceRef: candidate.sourceRef,
            sourceRevision: candidate.sourceRevision!,
          })),
          workspaceRevision: query.workspaceRevision,
          graphRevision,
          limit: graphLimit - graphV2Candidates.length,
          // Start with one admitted hop. Deeper paths remain an evaluated
          // challenger and must not silently widen the production candidate set.
          maxDepth: 1,
          });
          graphV2Candidates.push(...hits.filter(hit => refs.has(hit.sourceRef)));
        }
        for (const binding of graphV2Candidates) {
          if (binding.traversalDepth !== 1 || existingPacketKeys.has(binding.packetKey)) continue;
          existingPacketKeys.add(binding.packetKey);
          expanded.push({
            id: binding.packetKey,
            packetKey: binding.packetKey,
            sourceRef: binding.sourceRef,
            summary: '',
            content: '',
            score: binding.relationConfidence,
            scoreSource: 'ast_tree',
            retrievalExecutor: 'graph_v2_fanout',
            workspaceRevision: binding.workspaceRevision,
            sourceRevision: binding.sourceRevision,
            graphRevision: binding.graphRevision,
            graphEvidenceRefs: binding.relationPathIds.map((relationId) => `graph-v2:${relationId}`),
          });
        }
      } catch (error) {
        console.warn('[search-runtime] GraphV2 packet fanout unavailable:', (error as Error).message);
      }
      const expandedCanonicalIds = new Set<string>();
      try {
        const { createPostgresKagQuickHopReaderV1, executeKagQuickHopV1, quickHopEvidenceByTargetV1 } = await import('../atlas/integration/kag-quick-hop-v1.js');
        const { resolveKagPacketCandidateBindingsStrictV1 } = await import('../atlas/integration/kag-hypergraph-reader-v1.js');
        const quickHopReader = await createPostgresKagQuickHopReaderV1();
        const traversal = await executeKagQuickHopV1({
          seedCanonicalIds: canonicalIds,
          workspaceRevision: query.workspaceRevision,
          graphRevision,
        }, quickHopReader);
        for (const canonicalId of traversal.visitedCanonicalIds) {
          if (!canonicalIds.includes(canonicalId)
            && /^packet:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(canonicalId)) {
            expandedCanonicalIds.add(canonicalId);
          }
        }
        const naryBindings = await resolveKagPacketCandidateBindingsStrictV1(
          [...expandedCanonicalIds],
          { workspaceRevision: query.workspaceRevision, graphRevision },
        );
        const evidenceByTarget = quickHopEvidenceByTargetV1(traversal.paths);
        bindings.push(...naryBindings.flatMap((binding) => {
          const hyperedgeIds = evidenceByTarget.get(binding.canonicalId) ?? [];
          return hyperedgeIds.length > 0
            ? [{ ...binding, graphEvidenceRefs: hyperedgeIds.map((id) => `kag:${id}`) }]
            : [];
        }));
      } catch (error) {
        console.warn('[search-runtime] qualified n-ary graph fanout unavailable:', (error as Error).message);
      }
      for (const binding of bindings) {
        if (
          existingPacketKeys.has(binding.packetKey)
          || binding.workspaceRevision !== query.workspaceRevision
          || binding.graphRevision !== graphRevision
          || !binding.sourceRef.trim()
          || !/^sha256:[0-9a-f]{64}$/i.test(binding.sourceRevision)
        ) continue;
        existingPacketKeys.add(binding.packetKey);
        expanded.push({
          id: binding.packetKey,
          packetKey: binding.packetKey,
          sourceRef: binding.sourceRef,
          summary: '',
          content: '',
          score: seedScore * 0.8,
          scoreSource: 'ast_tree',
          workspaceRevision: binding.workspaceRevision,
          sourceRevision: binding.sourceRevision,
          graphRevision: binding.graphRevision,
          graphEvidenceRefs: binding.graphEvidenceRefs,
        });
        if (expanded.length >= Math.min(query.topK * 4, 64)) break;
      }
      return expanded;
    } catch (error) {
      console.warn('[search-runtime] qualified graph fanout unavailable:', (error as Error).message);
      return [];
    }
  }

  private async retrieveFunctionRegistryCandidates(query: SearchQuery): Promise<Candidate[]> {
    if (!this.functionRegistry || !query.workspaceRevision) return [];
    try {
      const { createPostgresFunctionRegistryRetrieverV1 } = await import(
        '../atlas/function-registry/function-registry-postgres-snapshot-loader-v1.js'
      );
      const retriever = createPostgresFunctionRegistryRetrieverV1({
        repoRoot: this.functionRegistry.repoRoot,
        expectedWorkspaceRevision: query.workspaceRevision,
        maxCandidates: Math.min(this.functionRegistry.maxCandidates ?? 8, 16),
      });
      const rows = await retriever.retrieve({
        query: query.text,
        limit: Math.min(query.topK * 2, 32),
        workspaceRevision: query.workspaceRevision,
      });
      return rows.flatMap((row) => {
        const treeNodeId = typeof row.metadata?.['tree_node_id'] === 'string'
          ? String(row.metadata['tree_node_id'])
          : undefined;
        const evidence = functionRegistryEvidenceFromMetadataV1({
          metadata: row.metadata,
          packetKey: row.packetKey,
          symbolVersionId: row.symbolVersionId,
          treeNodeId,
          sourceRevision: row.sourceRevision,
        });
        if (!evidence) return [];
        return [{
          functionRegistryEvidence: evidence,
          id: row.packetId ?? row.packetKey,
          packetKey: row.packetKey,
          packetId: row.packetId ?? null,
          symbolVersionId: row.symbolVersionId ?? null,
          sourceRef: row.sourceRef,
          summary: '',
          content: '',
          score: row.score ?? 0,
          scoreSource: 'ast_tree',
          workspaceRevision: row.workspaceRevision ?? query.workspaceRevision,
          sourceRevision: row.sourceRevision ?? undefined,
          retrievalExecutor: 'function_registry_verified_snapshot',
          treeNodeId,
          identityStatus: 'canonical',
          identitySource: 'symbol_version_id',
        }];
      });
    } catch (error) {
      console.warn('[search-runtime] function registry supplement unavailable:', (error as Error).message);
      return [];
    }
  }

  /**
   * Stage 2: Fuse candidates with RRF (Reciprocal Rank Fusion)
   * Only one fusion implementation. No other score combiners exist.
   */
  private async fuseCandidates(candidates: Candidate[], rejectConflictingSourceRevisions = false): Promise<FusedCandidate[]> {
    return fuseSearchRuntimeCandidates(candidates, { rejectConflictingSourceRevisions });
  }

  private getFusionIdentityKey(candidate: Candidate): string {
    return getFusionIdentityKey(candidate);
  }

  /**
   * Stage 3: Hydrate candidates into feature envelopes
   * Bulk fetch from Postgres to construct complete packet structures
   */
  private async hydrateCandidates(candidates: FusedCandidate[]): Promise<FeatureEnvelope[]> {
    return (await this.hydrateCandidatesWithProof(candidates)).envelopes;
  }

  private async hydrateCandidatesWithProof(
    candidates: FusedCandidate[],
    expected?: HydrationProofContext,
  ): Promise<HydratedCandidatesWithProof> {
    const { hydrateCandidatesWithProof } = await import('./hydrate-candidates.js');
    return hydrateCandidatesWithProof(candidates as any, expected);
  }

  /**
   * Stage 4: Rerank candidates with XGBoost + Mixedbread
   * XGBoost owns the initial ranking (top-20).
   * Mixedbread owns the final semantic reordering (top-5).
   * Nothing else reranks.
   */
  private async rerankCandidates(
    envelopes: FeatureEnvelope[],
    query: SearchQuery,
    runId: string,
    grant?: import('../atlas/execution/verified-context-service-v1.js').VerifiedContextWorkspaceScopeV1,
  ): Promise<Array<FeatureEnvelope & { model_version?: string; blended_score?: number }>> {
    if (this.injectedReranker) {
      const identity = (candidate: LaneCandidate) => ({
        packetKey: candidate.packetKey,
        sourceRef: candidate.sourceRef,
        sourceRevision: candidate.sourceRevision,
        workspaceRevision: candidate.workspaceRevision,
        representationId: candidate.representationId,
        representationRevision: candidate.representationRevision,
      });
      const inputs: LaneCandidate[] = [];
      const envelopesByKey = new Map<string, FeatureEnvelope>();

      for (const [index, envelope] of envelopes.entries()) {
        const packetKey = envelope.packet_key?.trim();
        const sourceRef = envelope.source_ref?.trim();
        if (!packetKey || !sourceRef || envelopesByKey.has(packetKey)) {
          console.warn('[stage:rerank] injected reranker skipped: candidate identity is missing or duplicated');
          return envelopes.map((item) => ({ ...item, model_version: 'injected-reranker-invalid-input' }));
        }
        const lane = envelope.retrieval_source;
        const normalizedLane = lane ? normalizeRetrievalLane(lane) : undefined;
        const rerankerLane: LaneCandidate['lane'] = normalizedLane === 'dense'
          ? 'dense'
          : normalizedLane === 'lexical'
            ? 'bm25'
            : lane === 'sparse' || lane === 'bm42' || lane === 'bm25' || lane === 'exact'
              || lane === 'ast' || lane === 'ast_tree' || lane === 'rg'
              || lane === 'rg_keyword' || lane === 'go-retrieval'
              ? lane === 'ast_tree'
                ? 'ast'
                : lane === 'rg_keyword'
                  ? 'rg'
                  : lane
              : 'exact';
        const candidate: LaneCandidate = {
          packetKey,
          sourceRef,
          sourceRevision: envelope.source_revision,
          workspaceRevision: envelope.workspace_revision,
          representationId: envelope.representation_id,
          representationRevision: envelope.representation_revision,
          rank: envelope.retrieved_rank ?? index + 1,
          score: envelope.retrieval_score ?? envelope.fusion_score ?? envelope.rrf_score ?? null,
          lane: rerankerLane,
          metadata: {
            ...(envelope.domain ? { domain: envelope.domain } : {}),
            ...(envelope.domain_class ? { domainClass: envelope.domain_class } : {}),
            ...(envelope.language ? { language: envelope.language } : {}),
            ...(envelope.kind ? { kind: envelope.kind } : {}),
          },
          fusionStage: 'search_runtime',
        };
        inputs.push(candidate);
        envelopesByKey.set(packetKey, envelope);
      }

      try {
        const result = await this.injectedReranker.rerank({ query: query.text, candidates: inputs });
        const ranked = result.ranked;
        const inputByKey = new Map(inputs.map((candidate) => [candidate.packetKey, candidate]));
        const rankedKeys = ranked.map((candidate) => candidate.packetKey);
        const validPermutation = ranked.length === inputs.length
          && new Set(rankedKeys).size === inputs.length
          && ranked.every((candidate) => {
            const original = inputByKey.get(candidate.packetKey);
            return original
              && JSON.stringify(identity(candidate)) === JSON.stringify(identity(original));
          });

        if (!validPermutation) {
          console.warn('[stage:rerank] injected reranker rejected: output is not an identity-preserving permutation');
          return envelopes.map((item) => ({ ...item, model_version: 'injected-reranker-invalid-output' }));
        }

        return ranked.map((candidate, index) => ({
          ...envelopesByKey.get(candidate.packetKey)!,
          model_version: result.modelVersion || this.injectedReranker!.modelVersion,
          blended_score: (ranked.length - index) / ranked.length,
        }));
      } catch (error) {
        console.warn('[stage:rerank] injected reranker failed; preserving retrieval order', error);
        return envelopes.map((item) => ({ ...item, model_version: 'injected-reranker-error-fallback' }));
      }
    }

    const { rerankCanonicalFeatureEnvelopes } = await import('./canonical-rerank-executor.js');
    const policyInput = buildPolicyStateFromRerankSignals({
      query: query.text,
      signals: envelopes.map((envelope) => ({
        denseScore: envelope.dense?.score ?? null,
        lexicalScore: envelope.lexical?.score ?? null,
        astScore: envelope.ast?.score ?? null,
        pageRankScore: envelope.authority?.page_rank ?? envelope.page_rank_score ?? null,
        communityScore: envelope.authority?.score ?? null,
        exactPathScore: envelope.ast?.score ?? envelope.metadata?.score ?? null,
      })),
      vramPressure: 0.25,
      contextPressure: Math.min(1, Math.max(0.05, envelopes.length / 24)),
      latencyPressure: query.rerankTier === 'deep' ? 0.55 : 0.25,
      cacheHitRatio: 0.5,
    });
    const policyState = buildPolicyStateVector(policyInput);
    const policyDecision = routePolicy(policyState);
    const executionBudget = budgetFor(policyDecision.budget, policyDecision.stateHint);

    // DIAGNOSTIC: Log input state
    console.info('[stage:rerank] input', {
      candidateCount: envelopes.length,
      packetKeys: envelopes.slice(0, 5).map(e => e.packet_key),
      policyAction: policyDecision.action,
      policyBudget: policyDecision.budget,
      policyStateHint: policyDecision.stateHint,
    });

    let boundScoreRows: BoundXgboostScoreRowsV1 | null = null;
    let scoreRowsSnapshotRevision: string | undefined;
    if (this.xgboostFeatureSource && grant && query.workspaceRevision && query.workspaceId &&
        grant.workspaceId === query.workspaceId && grant.workspaceRevision === query.workspaceRevision &&
        envelopes.every((envelope) => !!envelope.source_ref && grant.allowedSourceRefs.includes(envelope.source_ref))) {
      try {
        const bundle = await this.xgboostFeatureSource.resolve({
          requestId: runId, actorId: grant.actorId, workspaceId: grant.workspaceId,
          workspaceRevision: query.workspaceRevision, readOnly: this.readOnly, candidates: envelopes,
        });
        if (bundle) {
          scoreRowsSnapshotRevision = bundle.candidateSnapshotRevision;
          boundScoreRows = bindXgboostScoreRowsForBundleV1({
            bundle, manifest: this.xgboostFeatureSource.manifest,
            requestId: runId, workspaceRevision: query.workspaceRevision,
            candidates: envelopes.map((envelope) => ({
              packetKey: envelope.packet_key, sourceRef: envelope.source_ref,
              sourceRevision: envelope.source_revision, workspaceRevision: envelope.workspace_revision,
            })),
          });
        }
      } catch {
        console.warn('[stage:rerank] qualified feature source unavailable');
      }
    }

    const result = await rerankCanonicalFeatureEnvelopes(query.text, envelopes as any, {
      authScope: query.userId ?? this.userId ?? 'public',
      rendererVersion: 'search-runtime-v1',
      maxLength: executionBudget.maxContextTokens,
      topK: Math.min(
        query.topK,
        envelopes.length || query.topK,
        policyDecision.action === 'FAST_RERANK'
          ? executionBudget.maxFastRerankCandidates
          : (executionBudget.maxDeepRerankCandidates || executionBudget.maxFastRerankCandidates),
      ),
      rerankTier: query.rerankTier ?? (policyDecision.action === 'FAST_RERANK' ? 'fast' : 'deep'),
      // Feature snapshots can change while candidate text stays identical.
      cachePolicy: this.readOnly || this.xgboostFeatureSource ? 'disabled' : 'enabled',
      shadowReceiptPolicy: this.readOnly ? 'disabled' : 'enabled',
      policyDecision,
      policyState,
      executionBudget,
      boundScoreRows,
      scoreRowsRequestId: runId,
      scoreRowsWorkspaceRevision: query.workspaceRevision,
      scoreRowsSnapshotRevision,
    });

    // DIAGNOSTIC: Log output state
    console.info('[stage:rerank] output', {
      candidateCount: result.results.length,
      packetKeys: result.results.slice(0, 5).map(r => r.packet_key),
      modelVersion: result.provenance?.modelVersion,
      fallbackReason: result.provenance?.fallbackReason,
      cacheStatus: result.provenance?.cacheStatus,
      policyAction: result.provenance?.policyAction,
      policyBudget: result.provenance?.policyBudget,
      policyStateHint: result.provenance?.policyStateHint,
    });

    // SAFETY: Preserve input if output is empty (fail-open)
    if (result.results.length === 0 && envelopes.length > 0) {
      console.warn('[stage:rerank] reranker returned 0 results for', envelopes.length, 'inputs. Preserving retrieval order.');
      return envelopes.map((envelope, index) => ({
        ...envelope,
        model_version: 'retrieval_order_preserved',
        blended_score: undefined,
      }));
    }

    if (!this.readOnly) {
      const trainingRevisions = {
        workspaceRevision: query.workspaceRevision ?? '',
        sourceRevision: query.sourceRevision ?? '',
        representationRevision: String(query.representationRevision ?? ''),
        featureRevision: policyState.featureRevision,
      };

      if (hasNonPlaceholderPolicyTrainingRevisions(trainingRevisions)) {
        void appendSearchRuntimeTrainingRow({
          traceId: query.spanContext?.traceId ?? createHash('sha256').update(query.text).digest('hex').slice(0, 16),
          query: query.text,
          queryHash: createHash('sha256').update(query.text.toLowerCase()).digest('hex').slice(0, 16),
          policyState,
          policyDecision,
          rerankProvenance: result.provenance,
          revisions: trainingRevisions,
          labelProvenance: {
            source: result.provenance.crossEncoderUsed ? 'EXECUTION' : 'REPLAY',
            sourceRevision: result.provenance.modelVersion,
            sourceRefs: result.results.slice(0, 3).map((entry) => String(
              (entry as any).source_ref ??
              (entry as any).sourceRef ??
              (entry as any).packet_key ??
              (entry as any).packetKey ??
              (entry as any).feature_id ??
              (entry as any).featureId ??
              ''
            )).filter((value) => value.length > 0),
          },
          candidatePacketKeys: result.results.slice(0, 10).map((entry) => String(
            (entry as any).packet_key ??
            (entry as any).packetKey ??
            (entry as any).feature_id ??
            (entry as any).featureId ??
            ''
          )).filter((value) => value.length > 0),
          sourceRefs: result.results.slice(0, 5).map((entry) => String(
            (entry as any).source_ref ??
            (entry as any).sourceRef ??
            (entry as any).packet_key ??
            (entry as any).packetKey ??
            ''
          )).filter((value) => value.length > 0),
          executionId: result.provenance.cacheKey ?? undefined,
          labelConfidence: result.results.length > 0 ? 1 : 0.5,
        }).catch((error) => {
          console.warn('[stage:rerank] policy training export skipped:', error);
        });
      }
    }

    return result.results;
  }

  /**
   * KAG "next steps" item 1 (openspec/changes/parent-atlas-ace-rlm-bitfrost-integration):
   * looks up real hypergraph neighbor evidence for the final packet set via
   * `kag-hypergraph-reader-v1.ts`. Informational for final packets; candidate
   * expansion is performed before fusion by `expandGraphCandidates()`. Called
   * only after ranking is final, and never allowed to throw into the main
   * search path (fail-open, returns undefined on any error so `provenance`
   * simply omits the field, matching its pre-existing optional contract).
   */
  private async lookupHypergraphNeighbors(
    packets: FeatureEnvelope[],
    requestedWorkspaceRevision?: string | null,
  ): Promise<{
    graphRevision?: string;
    neighbors: Array<{ canonicalId: string; hyperedgeIds: string[] }>;
  } | undefined> {
    // Graph evidence is diagnostic only, but it must still be bound to one exact snapshot.
    const workspaceRevisions = new Set(packets.map((packet) => packet.workspace_revision?.trim()).filter(Boolean));
    const graphRevisions = new Set(packets.map((packet) => packet.graph_revision?.trim()).filter(Boolean));
    const workspaceRevision = workspaceRevisions.size === 1 ? [...workspaceRevisions][0] : undefined;
    const graphRevision = graphRevisions.size === 1 ? [...graphRevisions][0] : undefined;
    if (!workspaceRevision || !graphRevision) return undefined;
    if (requestedWorkspaceRevision?.trim() && requestedWorkspaceRevision.trim() !== workspaceRevision) return undefined;

    const packetKeys = [...new Set(packets.map((packet) => packet.packet_key?.trim()).filter((key): key is string => Boolean(key)))];
    if (packetKeys.length === 0) return undefined;
    try {
      const { resolvePacketKeyResolutionV2 } = await import('../atlas/identity/packet-identity-resolver.js');
      const resolutions = await Promise.all(packetKeys.map(async (packetKey) => {
        try {
          const resolution = await resolvePacketKeyResolutionV2(packetKey);
          return resolution.storagePacketKey === packetKey ? resolution : null;
        } catch {
          return null;
        }
      }));
      const canonicalIds = [...new Set(resolutions
        .map((resolution) => resolution?.canonicalPacketKey)
        .filter((key): key is string => Boolean(key)))];
      if (canonicalIds.length === 0) return undefined;
      const { readKagHypergraphNeighborsStrictV1 } = await import('../atlas/integration/kag-hypergraph-reader-v1.js');
      const receipt = await readKagHypergraphNeighborsStrictV1(canonicalIds, { workspaceRevision, graphRevision });
      // catch-all bucket, not a topic; excluded from provenance (hyperparameter, see OpenSpec visual/graph notes)
      const neighbors = receipt.neighbors.filter((n) => n.canonicalId !== 'topo:unclassified');
      return neighbors.length > 0 ? { graphRevision, neighbors } : undefined;
    } catch (error) {
      console.warn('[search-runtime] hypergraph neighbor lookup failed (non-blocking):', error);
      return undefined;
    }
  }

  /**
   * Helper: Extract which sources contributed to the final candidate set
   */
  private getRetrievalSources(candidates: Candidate[]): Array<'postgres_bm25' | 'postgres_fts' | 'postgres_trigram' | 'qdrant' | 'qdrant_768' | 'exact_symbol' | 'ast_tree' | 'rg_keyword'> {
    const sources = new Set<'postgres_bm25' | 'postgres_fts' | 'postgres_trigram' | 'qdrant' | 'qdrant_768' | 'exact_symbol' | 'ast_tree' | 'rg_keyword'>();
    for (const c of candidates) {
      if (c.scoreSource !== 'schema') {
        sources.add(c.scoreSource);
      }
    }
    return Array.from(sources);
  }

  private buildRetrievalProof(input: {
    query: SearchQuery;
    rawCandidates: Candidate[];
    fusedCandidates: FusedCandidate[];
    hydrationProof: HydrationProofSummary;
    hydratedPackets?: FeatureEnvelope[];
    rerankedPackets?: FeatureEnvelope[];
    postProcessedPacketKeys?: string[];
    postProcessDecisions?: import('./post-process-reranker.js').PostProcessDecision[];
    finalPackets: FeatureEnvelope[];
    postProcessedCount: number;
    rerankedCount: number;
    laneReceipts?: import('./retrieve-candidates.js').RetrievalLaneReceipt[];
    nlutStageReceipt?: RetrievalProofSummary['nlutStageReceipt'];
    actorGrantReceipt?: RetrievalProofSummary['actorGrantReceipt'];
  }): RetrievalProofSummary {
    const { query, rawCandidates, fusedCandidates, hydrationProof, finalPackets } = input;
    const rawQdrantCount = rawCandidates.filter((candidate) => candidate.scoreSource === 'qdrant' || candidate.scoreSource === 'qdrant_768').length;
    const semanticLaneCount = rawQdrantCount;
    const lexicalLaneCount = rawCandidates.filter((candidate) => candidate.scoreSource === 'postgres_bm25' || candidate.scoreSource === 'postgres_fts' || candidate.scoreSource === 'postgres_trigram').length;
    const graphLaneCount = rawCandidates.filter((candidate) => candidate.scoreSource === 'ast_tree').length;
    const pagerankLaneCount = finalPackets.filter((packet) => typeof packet.page_rank_score === 'number' && Number.isFinite(packet.page_rank_score)).length;
    const summaryLaneCount = rawCandidates.filter((candidate) => candidate.scoreSource === 'rg_keyword').length;
    const rrfInputLaneCounts = rawCandidates.reduce<Record<string, number>>((acc, candidate) => {
      const key = candidate.scoreSource;
      acc[key] = (acc[key] ?? 0) + 1;
      return acc;
    }, {});
    const uniqueSymbolKeys = new Set<string>();
    let duplicateSymbolVersionCount = 0;
    for (const candidate of rawCandidates) {
      const key = this.getFusionIdentityKey(candidate);
      if (uniqueSymbolKeys.has(key)) {
        duplicateSymbolVersionCount += 1;
      } else {
        uniqueSymbolKeys.add(key);
      }
    }

    return {
      requestedTopK: query.topK,
      oversampleFactor: rawCandidates.length > 0 ? Math.max(1, Math.ceil(rawCandidates.length / Math.max(1, query.topK))) : 0,
      rawQdrantCount,
      canonicalJoinedCount: hydrationProof.canonicalJoinedCount,
      canonicalJoinMissingCount: hydrationProof.canonicalJoinMissingCount,
      workspaceRejectedCount: hydrationProof.workspaceRejectedCount,
      workspaceRevisionRejectedCount: hydrationProof.workspaceRevisionRejectedCount,
      sourceRevisionRejectedCount: hydrationProof.sourceRevisionRejectedCount,
      representationRejectedCount: hydrationProof.representationRejectedCount,
      representationRevisionRejectedCount: hydrationProof.representationRevisionRejectedCount,
      duplicateSymbolVersionCount,
      acceptedUniqueSymbolCount: fusedCandidates.length,
      semanticLaneCount,
      lexicalLaneCount,
      graphLaneCount,
      pagerankLaneCount,
      summaryLaneCount,
      graphScoreAttachedCount: hydrationProof.graphScoreAttachedCount,
      graphScoreMissingCount: hydrationProof.graphScoreMissingCount,
      summaryResolvedCount: hydrationProof.summaryResolvedCount,
      summaryStaleRejectedCount: hydrationProof.summaryStaleRejectedCount,
      rrfInputLaneCounts,
      rrfOutputCount: fusedCandidates.length,
      finalContextCount: finalPackets.length,
      validationReasons: hydrationProof.validationReasons,
      hydrationCandidateResolutions: hydrationProof.candidateResolutions,
      ...(input.laneReceipts ? { laneReceipts: input.laneReceipts } : {}),
      ...(input.nlutStageReceipt ? { nlutStageReceipt: input.nlutStageReceipt } : {}),
      ...(input.actorGrantReceipt ? { actorGrantReceipt: input.actorGrantReceipt } : {}),
      functionRegistry: buildFunctionRegistryRetrievalProofV1({
        enabled: this.functionRegistry !== undefined,
        readOnly: this.readOnly,
        candidates: rawCandidates,
        hydratedPackets: input.hydratedPackets,
        rerankedPackets: input.rerankedPackets,
        postProcessedPacketKeys: input.postProcessedPacketKeys,
        postProcessDecisions: input.postProcessDecisions,
        finalPackets,
      }),
    };
  }

  /**
   * Cross-corpus RRF fusion over verified `OrdinalUniverseMapV1` selections
   * (`PACKET_CANDIDATE`, `EXTERNAL_DOC_CHUNK`, `OPENSPEC_TASKCARD`) through the
   * single SearchRuntime fusion owner without coercing chunk/task keys into `packetKey`.
   */
  async fuseUniverseSelections(input: {
    requestId: string;
    lanes: readonly import('../atlas/retrieval/search-runtime-selected-candidate-set-v1.js').SearchRuntimeUniverseSelectedCandidateSetV1[];
    logicalLanes?: readonly ('LEXICAL' | 'SEMANTIC' | undefined)[];
    rrfK?: number;
  }) {
    const { fuseCrossCorpusUniverseSelectionsV1 } = await import(
      '../atlas/retrieval/search-runtime-selected-candidate-set-v1.js'
    );
    return fuseCrossCorpusUniverseSelectionsV1(input);
  }
}

/**
 * Same precedence as `identity-resolution.ts`, kept here for exact backward-compatible ranking
 * behavior. RF5-LIVE-REPLAY-01 (2026-09-02) found a real over-merge risk in the `packetKey` tier:
 * `packetKey` is file/packet-granular, not chunk-granular, so two legitimately distinct chunks of
 * the same packet would otherwise collapse into one fused result under this key alone. When
 * `canonicalChunkId` (RF-QDRANT-HYDRATION-02's hydrated, Qdrant-validated chunk identity) is
 * present, it disambiguates the `packetKey` tier by chunk. Absent on every candidate before that
 * wiring existed, so this is purely additive -- zero behavior change when `canonicalChunkId` is
 * unset, which covers 100% of pre-existing candidates/tests. `symbolVersionId` is left untouched:
 * it is already symbol/version-granular and does not need chunk disambiguation.
 */
export function getFusionIdentityKey(candidate: Candidate): string {
  const symbolVersionId = candidate.symbolVersionId?.trim();
  if (symbolVersionId) return symbolVersionId;
  const packetKey = candidate.packetKey?.trim();
  if (packetKey) {
    const canonicalChunkId = candidate.canonicalChunkId?.trim();
    return canonicalChunkId ? `${packetKey}::chunk:${canonicalChunkId}` : packetKey;
  }
  return candidate.id;
}

/**
 * Revision-qualified identity for fusion. A candidate with both source and workspace revisions
 * must not merge with the same packet/chunk key from another revision. Candidates without both
 * revisions retain the pre-existing key for compatibility, but remain visibly unqualified in
 * their candidate envelope and cannot be promoted by this function.
 */
function getRevisionQualifiedFusionIdentityKey(candidate: Candidate): string {
  const identityKey = getFusionIdentityKey(candidate);
  const sourceRevision = candidate.sourceRevision?.trim();
  const workspaceRevision = candidate.workspaceRevision?.trim();
  const isRevision = (value: string | undefined): value is string =>
    Boolean(value && /^sha256:[0-9a-f]{64}$/i.test(value));
  if (!isRevision(sourceRevision) || !isRevision(workspaceRevision)) return identityKey;
  return `revision:${workspaceRevision}::${sourceRevision}::${identityKey}`;
}

function getFusionBackendIdentityKey(candidate: Candidate): string {
  return (
    candidate.fallback_id?.trim() ||
    candidate.qdrantPointId?.trim() ||
    candidate.treeNodeId?.trim() ||
    candidate.id.trim() ||
    getFusionIdentityKey(candidate)
  );
}

/**
 * RF7-LANE-ALIAS-CONVERGENCE-01: dense/lexical alias recognition now consults the same shared
 * table as `rrf-fuse.ts`'s `toLogicalLaneName()` (`retrieval-lane-aliases.ts`) instead of a
 * second, independently hand-maintained alias list. FTS and trigram remain distinct provenance
 * values while both normalize to the one logical lexical vote.
 */
function getFusionLogicalLane(candidate: Candidate): LogicalRetrievalLane {
  if (candidate.embeddingLane === 'bm42') return 'bm42';
  if (candidate.embeddingLane === 'dense_768') return 'dense';

  const aliasLane = normalizeRetrievalLane(candidate.scoreSource);
  if (aliasLane === 'dense' || aliasLane === 'lexical') return aliasLane;

  switch (candidate.scoreSource) {
    case 'exact_symbol':
      return 'exact';
    case 'ast_tree':
      return 'ast';
    case 'schema':
      return 'schema';
    case 'rg_keyword':
      return 'rg';
    default:
      return 'lexical';
  }
}

/**
 * The injected-retriever path must not infer source provenance from a broad adapter name.
 * Go Retrieval can multiplex logical lanes, so it must declare the actual score source in metadata.
 * The sparse and BM42 compatibility adapters are inert until their real producers are admitted.
 */
function scoreSourceForInjectedLane(candidate: LaneCandidate): Candidate['scoreSource'] {
  switch (candidate.lane) {
    case 'dense': return 'qdrant_768';
    case 'exact': return 'exact_symbol';
    case 'ast': return 'ast_tree';
    case 'bm25': {
      const declared = candidate.metadata?.['score_source'];
      const lexicalSources: readonly Candidate['scoreSource'][] = ['postgres_bm25', 'postgres_fts', 'postgres_trigram'];
      return typeof declared === 'string' && lexicalSources.includes(declared as Candidate['scoreSource'])
        ? declared as Candidate['scoreSource']
        : 'postgres_fts';
    }
    case 'rg': return 'rg_keyword';
    case 'sparse':
    case 'bm42':
      throw new Error(`INERT_RETRIEVAL_LANE_RETURNED_CANDIDATES:${candidate.lane}`);
    case 'go-retrieval': {
      const declared = candidate.metadata?.['score_source'];
      const allowed: readonly Candidate['scoreSource'][] = [
        'postgres_bm25', 'postgres_fts', 'postgres_trigram', 'qdrant', 'qdrant_768', 'exact_symbol', 'ast_tree', 'schema', 'rg_keyword',
      ];
      if (typeof declared === 'string' && allowed.includes(declared as Candidate['scoreSource'])) {
        return declared as Candidate['scoreSource'];
      }
      throw new Error('GO_RETRIEVAL_SCORE_SOURCE_REQUIRED');
    }
    default:
      throw new Error(`UNMAPPED_RETRIEVAL_SCORE_PROVENANCE:${String(candidate.lane)}`);
  }
}

/** Selects exact-identity dense candidates before RRF for bounded downstream graph seeding. */
export function selectDenseSearchSeedPacketKeys(candidates: Candidate[], limit = 5): string[] {
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) return [];

  const denseByPacket = new Map<string, Candidate>();
  for (const candidate of candidates) {
    const packetKey = candidate.packetKey?.trim();
    if (
      !packetKey ||
      candidate.identityStatus !== 'canonical' ||
      getFusionLogicalLane(candidate) !== 'dense' ||
      !Number.isFinite(candidate.score)
    ) continue;
    const previous = denseByPacket.get(packetKey);
    if (!previous || candidate.score > previous.score) denseByPacket.set(packetKey, candidate);
  }

  return Array.from(denseByPacket.entries())
    .sort(([packetKeyA, candidateA], [packetKeyB, candidateB]) =>
      candidateB.score - candidateA.score || packetKeyA.localeCompare(packetKeyB),
    )
    .slice(0, limit)
    .map(([packetKey]) => packetKey);
}

function compareIdentityKeys(a: Candidate, b: Candidate): number {
  const keyA = getRevisionQualifiedFusionIdentityKey(a);
  const keyB = getRevisionQualifiedFusionIdentityKey(b);
  if (keyA !== keyB) return keyA.localeCompare(keyB);

  const backendA = getFusionBackendIdentityKey(a);
  const backendB = getFusionBackendIdentityKey(b);
  if (backendA !== backendB) return backendA.localeCompare(backendB);

  return a.scoreSource.localeCompare(b.scoreSource) || a.sourceRef.localeCompare(b.sourceRef) || a.id.localeCompare(b.id);
}

function compareRepresentativeCandidates(a: Candidate, b: Candidate): number {
  const scoreDelta = b.score - a.score;
  if (Math.abs(scoreDelta) > 1e-12) return scoreDelta;
  return compareIdentityKeys(a, b);
}

function compareLaneOrder(a: LogicalRetrievalLane, b: LogicalRetrievalLane): number {
  const order: LogicalRetrievalLane[] = ['dense', 'lexical', 'exact', 'ast', 'schema', 'rg', 'bm42'];
  return order.indexOf(a) - order.indexOf(b);
}

function compareFusedCandidates(a: FusedCandidate, b: FusedCandidate): number {
  const scoreDelta = b.fusionScore - a.fusionScore;
  if (Math.abs(scoreDelta) > 1e-12) return scoreDelta;
  if (a.identityStatus !== b.identityStatus) {
    return a.identityStatus === 'canonical' ? -1 : 1;
  }
  const laneA = a.laneEvidence?.[0]?.lane ?? getFusionLogicalLane(a);
  const laneB = b.laneEvidence?.[0]?.lane ?? getFusionLogicalLane(b);
  const laneDelta = compareLaneOrder(laneA, laneB);
  if (laneDelta !== 0) return laneDelta;
  const keyA = a.identityStatus === 'canonical' ? getFusionIdentityKey(a) : getFusionBackendIdentityKey(a);
  const keyB = b.identityStatus === 'canonical' ? getFusionIdentityKey(b) : getFusionBackendIdentityKey(b);
  if (keyA !== keyB) return keyA.localeCompare(keyB);
  return a.scoreSource.localeCompare(b.scoreSource) || a.sourceRef.localeCompare(b.sourceRef) || a.id.localeCompare(b.id);
}

/**
 * Stage 2 fusion core, extracted to a standalone module-level function so it's directly
 * unit-testable without instantiating `SearchRuntime` (which requires live Postgres/Qdrant
 * config). Behavior is unchanged from the original private-method implementation except for two
 * fixes: (1) within-lane ranking now keeps the best rank on a duplicate identity instead of
 * letting a later, worse-ranked duplicate silently overwrite it; (2) `identityStatus`/
 * `identitySource` (from `retrieve-candidates.ts`'s `deriveIdentity` tagging) now propagate onto
 * the fused output instead of being dropped.
 */
export function fuseSearchRuntimeCandidates(
  candidates: Candidate[],
  options: { method?: 'rrf' | 'dbsf'; rejectConflictingSourceRevisions?: boolean } = {},
): FusedCandidate[] {
  // RRF is the production default. DBSF (mean +/- 3 sigma per lane, summed) is an evaluation challenger.
  const method = options.method ?? 'rrf';
  // Drop malformed candidates before grouping
  const nonEmpty = candidates.filter(
    c => c.packetKey && c.packetKey.trim() !== '' && c.sourceRef && c.sourceRef.trim() !== ''
  );
  // RF5 opt-in guard: when enabled, reject any candidate whose packetKey presents conflicting
  // sourceRevisions across executors BEFORE lane grouping or RRF arithmetic.
  let valid = nonEmpty;
  if (options.rejectConflictingSourceRevisions) {
    const revByPacketKey = new Map<string, string>();
    const conflictingKeys = new Set<string>();
    for (const c of nonEmpty) {
      const rev = c.sourceRevision?.trim();
      if (!rev) continue;
      const prior = revByPacketKey.get(c.packetKey);
      if (prior && prior !== rev) {
        conflictingKeys.add(c.packetKey);
      } else {
        revByPacketKey.set(c.packetKey, rev);
      }
    }
    if (conflictingKeys.size > 0) {
      valid = nonEmpty.filter(c => !conflictingKeys.has(c.packetKey));
    }
  }

  interface LaneGroup {
    lane: LogicalRetrievalLane;
    outputKey: string;
    identityStatus: 'canonical' | 'projection_exact' | 'source_group' | 'degraded';
    canonicalKey: string | null;
    backendKey: string;
    representative: Candidate;
    bestRank: number;
    bestScore: number;
    supportingHitCount: number;
    supportingBackendIds: Set<string>;
    executorIds: Set<string>;
    contributingSources: Set<Candidate['scoreSource']>;
  }

  interface AggregatedCandidate {
    outputKey: string;
    identityStatus: 'canonical' | 'projection_exact' | 'source_group' | 'degraded';
    representative: Candidate;
    fusionScore: number;
    laneEvidence: LaneEvidence[];
    contributingSources: Set<Candidate['scoreSource']>;
  }

  const laneBuckets = new Map<LogicalRetrievalLane, Candidate[]>();
  for (const candidate of valid) {
    const lane = getFusionLogicalLane(candidate);
    const bucket = laneBuckets.get(lane) ?? [];
    bucket.push(candidate);
    laneBuckets.set(lane, bucket);
  }

  const laneGroups: LaneGroup[] = [];
  for (const lane of ['dense', 'lexical', 'exact', 'ast', 'schema', 'rg', 'bm42'] as const) {
    const laneCards = [...(laneBuckets.get(lane) ?? [])].sort((a, b) => {
      const scoreDelta = b.score - a.score;
      if (Math.abs(scoreDelta) > 1e-12) return scoreDelta;
      return compareIdentityKeys(a, b);
    });

    const groups = new Map<string, LaneGroup>();
    laneCards.forEach((candidate) => {
      const identityStatus = candidate.identityStatus ?? 'canonical';
      const canonicalKey = identityStatus === 'canonical' ? getRevisionQualifiedFusionIdentityKey(candidate) : null;
      const backendKey = getFusionBackendIdentityKey(candidate);
      const executorId = candidate.retrievalExecutor?.trim() || candidate.scoreSource;
      const outputKey = identityStatus === 'canonical'
        ? `canonical:${canonicalKey}`
        : `degraded:${backendKey}::${lane}`;

      const existing = groups.get(outputKey);
      if (!existing) {
        groups.set(outputKey, {
          lane,
          outputKey,
          identityStatus,
          canonicalKey,
          backendKey,
          representative: candidate,
          bestRank: groups.size + 1,
          bestScore: candidate.score,
          supportingHitCount: 1,
          supportingBackendIds: new Set([backendKey]),
          executorIds: new Set([executorId]),
          contributingSources: new Set([candidate.scoreSource]),
        });
        return;
      }

      existing.supportingHitCount += 1;
      existing.supportingBackendIds.add(backendKey);
      existing.executorIds.add(executorId);
      existing.contributingSources.add(candidate.scoreSource);
    });

    laneGroups.push(...groups.values());
  }

  const dbsfStats = new Map<LogicalRetrievalLane, { mean: number; sigma: number }>();
  if (method === 'dbsf') {
    for (const lane of new Set(laneGroups.map((group) => group.lane))) {
      const scores = laneGroups.filter((group) => group.lane === lane).map((group) => group.bestScore);
      if (!scores.every(Number.isFinite)) throw new Error(`DBSF_NON_FINITE_LANE_SCORE:${lane}`);
      const mean = scores.reduce((sum, x) => sum + x, 0) / scores.length;
      const sigma = Math.sqrt(scores.reduce((sum, x) => sum + (x - mean) ** 2, 0) / scores.length);
      dbsfStats.set(lane, { mean, sigma });
    }
  }
  const laneContribution = (group: LaneGroup): number => {
    const stats = dbsfStats.get(group.lane);
    if (!stats) return 1 / (60 + group.bestRank);
    if (stats.sigma <= 1e-12) return 0.5;
    return Math.min(1, Math.max(0, (group.bestScore - (stats.mean - 3 * stats.sigma)) / (6 * stats.sigma)));
  };

  const aggregates = new Map<string, AggregatedCandidate>();
  for (const group of laneGroups) {
    const contribution = laneContribution(group);
    const laneEvidence: LaneEvidence = {
      lane: group.lane,
      bestRank: group.bestRank,
      bestScore: group.bestScore,
      contributionCount: 1,
      supportingHitCount: group.supportingHitCount,
      supportingBackendIds: Array.from(group.supportingBackendIds).sort(),
      executorIds: Array.from(group.executorIds).sort(),
      contributingSources: Array.from(group.contributingSources).sort(),
    };

    const outputKey = group.identityStatus === 'canonical'
      ? `canonical:${group.canonicalKey ?? getRevisionQualifiedFusionIdentityKey(group.representative)}`
      : group.outputKey;

    const existing = aggregates.get(outputKey);
    if (!existing) {
      aggregates.set(outputKey, {
        outputKey,
        identityStatus: group.identityStatus,
        representative: group.representative,
        fusionScore: contribution,
        laneEvidence: [laneEvidence],
        contributingSources: new Set(group.contributingSources),
      });
      continue;
    }

    existing.fusionScore += contribution;
    existing.contributingSources = new Set([...existing.contributingSources, ...group.contributingSources]);
    existing.laneEvidence.push(laneEvidence);
    if (compareRepresentativeCandidates(group.representative, existing.representative) < 0) {
      existing.representative = group.representative;
    }
  }

  return Array.from(aggregates.values())
    .map((aggregate) => {
      const orderedLaneEvidence = [...aggregate.laneEvidence].sort((a, b) => compareLaneOrder(a.lane, b.lane));
      const contributionSources = Array.from(aggregate.contributingSources).sort();
      return {
        ...aggregate.representative,
        fusionScore: aggregate.fusionScore,
        rankBefore: 0,
        contributingLanes: contributionSources,
        laneEvidence: orderedLaneEvidence,
        identityStatus: aggregate.identityStatus,
      };
    })
    .sort(compareFusedCandidates)
    .map((candidate, idx) => ({
      ...candidate,
      rankBefore: idx + 1,
    }));
}

/**
 * Factory for creating search runtime instances (production path — no injected adapters).
 * Backward-compatible: existing callers require no changes.
 */
export function createSearchRuntime(config?: {
  userId?: string;
  caseId?: string;
  readOnly?: boolean;
  lexicalOnly?: boolean;
  reranker?: SearchRuntimeConfig['reranker'];
  functionRegistry?: SearchRuntimeConfig['functionRegistry'];
  semanticAstSource?: SearchRuntimeConfig['semanticAstSource'];
  xgboostFeatureSource?: SearchRuntimeConfig['xgboostFeatureSource'];
}): SearchRuntime {
  return new SearchRuntime(config ?? {});
}

/**
 * Production factory with explicitly wired DI adapters.
 * Each adapter is fail-closed: returns [] on any error, never throws.
 */
export function createProductionSearchRuntime(config?: {
  userId?: string;
  caseId?: string;
  readOnly?: boolean;
  lexicalOnly?: boolean;
  reranker?: SearchRuntimeConfig['reranker'];
  functionRegistry?: SearchRuntimeConfig['functionRegistry'];
  semanticAstSource?: SearchRuntimeConfig['semanticAstSource'];
  xgboostFeatureSource?: SearchRuntimeConfig['xgboostFeatureSource'];
  postProcessConfig?: SearchRuntimeConfig['postProcessConfig'];
}): SearchRuntime {
  return new SearchRuntime({ ...(config ?? {}) });
}
