/**
 * Unified Retrieval + Summarization Orchestrator
 *
 * Coordinates the complete pipeline:
 * Postgres truth → embeddinggemma 768d → [STAGE 1.5: Rust N-API optional] → Qdrant named-vector
 * → Qdrant RRF fusion → TurboVec prefilter → Postgres join
 * → LangExtract + configured llama-server summary
 *
 * Each service has a clear job:
 * - Postgres: canonical packet truth, joins, provenance, summaries
 * - Rust N-API: optional GPU-accelerated slot manifest search (8× faster, fallback to Qdrant on error)
 * - Qdrant: GPU vector index + named-vector search + RRF
 * - TurboVec: CUDA RAM prefilter/rerank + 768→64 latent transform
 * - Go Retrieval: fast API facade + orchestration
 * - llama-server: bounded, model-resolved summaries
 */

import fetch from 'node-fetch';
import { Pool } from 'pg';
import { getRgPool, type RgSearchOptions } from '$lib/server/search/rg-pool.js';
import { combineRRFLanes } from './rrf-combiner-utils.js';
import type { FusionIdentityEnvelopeV1 } from './fusion-contribution-v1.js';
import { turbovecSearch, type TurboVecSearchResult } from './turbovec-prefilter.js';
import type { TurboVecCandidateIdentity } from '$lib/server/grpc/turbovec-cuda-client.js';
import type { SearchFilter, SearchLane } from './types.js';
import type { SearchTier } from './search-contract.js';
import { inferRetrievalTier } from './search-contract.js';
import { embedQueryForLane, type QueryVectorBundle } from './embedding-service.js';
import type { Semantic768QueryExecutionEvidence } from '../embedding/canonical-embed.js';
import { legacyEmbeddingEnabled } from '../embedding/legacy-embedding-retired-v1.js';
import { EG2_CODEBASE_REPRESENTATION_ID, EG2_STORED_MODEL_REVISION, embedEg2CodeQueryV1, type Eg2CodeQueryEvidenceV1 } from './eg2-codebase-query-v1.js';
import { executeProviderEmbeddingV1 } from '$lib/server/embedding/embedding-provider-executor-v1.js';
import {
  resolveSemanticLane,
  assertSemantic768,
  CANONICAL_QDRANT_COLLECTION,
} from '$lib/server/embedding/embedding-contract-768.js';
import { createCodebaseSearchBackendFromEnv } from '$lib/server/search/create-codebase-search-backend.js';
import type { SearchBackendResult } from '$lib/server/search/search-backend.js';
import {
  resolveParentAtlasContext,
  enrichFilterWithDomainTaxonomy,
  batchResolveParentAtlasContext,
  type ParentAtlasContext
} from './parent-atlas-bridge.js';
import {
  createReadOnlySideEffectReceiptBuilderV1,
  type QueryExecutionModeV1,
  type ReadOnlySideEffectReceiptV1,
} from '$lib/server/execution/query-execution-policy-v1.js';
import { resolveTrustedWorkspaceAuthorityV1 } from './trusted-workspace-authority-v1.js';
import { selectDiverseCandidates } from './latent256-dedup.js';
import type { Latent256CandidateProviderV1 } from './latent256-candidate-provider.js';

export interface RetrievalConfig {
  qdrant: { host: string; port: number };
  turbovec: { host: string; port: number };
  goRetrieval: { host: string; port: number };
  postgres: { host: string; port: number; user: string; password: string; database: string };
  ollamaEmbedding: { host: string; port: number };
  llamaServer: { host: string; port: number };
  /** Experimental candidate-side dedup. Disabled unless explicitly enabled by a caller. */
  latent256Dedup?: {
    enabled: boolean;
    threshold: number;
    finalK: number;
    candidatePoolK: number;
    checkpointRevision: string;
    candidateSnapshotRevision: string;
    representationRevision: string;
    /** Test/replay injection point; production defaults to the Postgres provider. */
    provider?: Latent256CandidateProviderV1;
  };
}

export interface RetrievalRequest {
  query: string;
  lanes?: SearchLane[];
  limit?: number;
  includePayload?: boolean;
  useRRF?: boolean;
  useLexical?: boolean;
  useAST?: boolean;
  useRgPool?: boolean;
  retrievalTier?: SearchTier;
  filters?: SearchFilter;
  /**
   * Retrieval has no mutating mode: READ_ONLY (default) and OBSERVED_READ_ONLY are accepted,
   * MUTATING is rejected. The orchestrator itself performs reads only.
   */
  executionMode?: QueryExecutionModeV1;
}

export type QdrantPointId = string | number;

export interface CandidateIdentityV1 {
  /** Canonical codebase_chunk_index.id; distinct from packet and projection coordinates. */
  candidateId: string | null;
  /** Projection coordinate only; never treated as canonical packet identity. */
  qdrantPointId: QdrantPointId | null;
  packetKey: string | null;
  sourceRef: string | null;
  sourceRevision: string | null;
  workspaceRevision: string | null;
  symbolVersionId: string | null;
  /** Exact evidence references from the PROVEN packet-chunk lineage bridge; null when no bridge row exists. */
  evidenceRefs?: readonly string[] | null;
  /** How packetKey was bound: the proven lineage bridge, a unique source_ref (weaker, not revision-qualified), or not bound. */
  packetBinding?: 'LINEAGE_PROVEN' | 'SOURCE_REF_UNIQUE' | 'NONE';
  /** EXACT_BINDING: source_ref + whole-file digest matched the admitted workspace binding. REVISION_CONFLICT: bridge and binding disagree, so no revision is attached. */
  revisionBinding?: 'EXACT_BINDING' | 'REVISION_CONFLICT' | 'NONE';
  identitySource: 'QDRANT_PAYLOAD_V1' | 'POSTGRES_CANONICAL_V1' | 'NOT_AVAILABLE';
  missingFields: readonly (
    | 'packetKey'
    | 'sourceRef'
    | 'sourceRevision'
    | 'workspaceRevision'
  )[];
}

export interface RankedCandidate {
  id: string;
  identity: CandidateIdentityV1;
  /** Exact codebase_chunk_index.id when the canonical Postgres join resolved it. */
  candidateId?: string;
  /** Compatibility accessors; canonical callers should consume `identity`. */
  qdrantPointId: QdrantPointId | null;
  packetKey?: string;
  sourceRef?: string;
  sourceRevision?: string;
  workspaceRevision?: string;
  /** Sidecar provenance for diagnostics only; it is not a fusion identity or authority proof. */
  executorProvenance?: {
    executor: 'turbovec';
    authority: 'PROPOSAL_ONLY';
    fusionEligibility: 'UNQUALIFIED';
    identity: TurboVecCandidateIdentity;
  };
  score: number;
  path: string;
  symbol: string;
  kind: string;
  ranks: {
    qdrant_dense?: number;
    turbovec?: number;
    rg_lexical?: number;
    ast_relation?: number;
    postgres?: number;
    freshness?: number;
  };
  rg_matches?: number;
}

interface CanonicalFusionBindingV1 {
  candidateId: string;
  qdrantPointId: string | null;
  relative_path: string;
  symbol: string;
  kind: string;
  packetKey: string | null;
  sourceRef: string | null;
  sourceRevision: string | null;
  workspaceRevision: string | null;
  representationRevision: string | null;
  evidenceRefs: readonly string[] | null;
  revisionBinding: 'EXACT_BINDING' | 'REVISION_CONFLICT' | 'NONE';
  packetBinding: 'LINEAGE_PROVEN' | 'SOURCE_REF_UNIQUE' | 'NONE';
  fusionIdentity?: FusionIdentityEnvelopeV1;
}

export type RetrievalLaneStatusV1 =
  | { status: 'OK'; executor?: string; note?: string }
  | { status: 'DISABLED' }
  | { status: 'UNAVAILABLE'; reason: string; detail?: string };

export type LexicalLaneResultV1 =
  | { status: 'OK'; hits: Array<{ id: string; file: string; line: number; score: number; rank: number }> }
  | {
      status: 'UNAVAILABLE';
      reason: 'RG_EXEC_FAILED' | 'RG_NOT_FOUND' | 'INVALID_QUERY';
      detail?: string;
      hits: [];
    };

export interface RetrievalResult {
  candidates: RankedCandidate[];
  /** Query-side embedding receipt only; unqualified metadata is diagnostic, not candidate evidence. */
  queryEmbeddingEvidence?: Semantic768QueryExecutionEvidence | null;
  /** How the EG2 query vector was produced (no vector). Null when the legacy lane ran or embedding failed. */
  eg2QueryEvidence?: Eg2CodeQueryEvidenceV1 | null;
  /** Implementation telemetry of the stages that ran (all reads). Not independent proof of zero writes. */
  read_only_receipt?: ReadOnlySideEffectReceiptV1;
  /** Per-lane availability. An unavailable lane contributes zero votes and is never reported as OK. */
  lanes?: { semantic: RetrievalLaneStatusV1; lexical: RetrievalLaneStatusV1 };
  /** NO_EVIDENCE: no lane produced a candidate; nothing is fabricated. */
  evidence_status?: 'OK' | 'NO_EVIDENCE';
  timing: {
    embedding: number;
    qdrant_search: number;
    qdrant_rrf?: number;
    turbovec_transform: number;
    postgres_join: number;
    total: number;
  };
  stages_completed: string[];
  fallback_used: boolean;
}

export interface SummarizationRequest {
  candidates: RankedCandidate[];
  query: string;
  max_tokens?: number;
  temperature?: number;
}

export interface SummarizationResult {
  summary: string;
  extracted_entities: string[];
  key_relations: Array<{ from: string; relation: string; to: string }>;
  confidence: number;
  model: string;
  timing: number;
}

const DEFAULT_CONFIG: RetrievalConfig = {
  qdrant: { host: '127.0.0.1', port: 6333 },
  turbovec: { host: '127.0.0.1', port: 8791 },
  goRetrieval: { host: '127.0.0.1', port: 8100 },
  postgres: {
    host: process.env.POSTGRES_HOST || '127.0.0.1',
    port: parseInt(process.env.POSTGRES_PORT || '5434'),
    user: process.env.POSTGRES_USER || 'legal_admin',
    password: process.env.POSTGRES_PASSWORD || '',
    database: process.env.POSTGRES_DB || 'legal_ai_db'
  },
  ollamaEmbedding: { host: '127.0.0.1', port: 11434 },
  llamaServer: { host: '127.0.0.1', port: 8090 }
};

let unifiedRetrievalRuntimeInitialized = false;

/**
 * Explicit boot hook for orchestrator startup policy.
 * Keep module import side-effect free; perform environment-dependent setup here.
 */
export async function initializeUnifiedRetrievalRuntime(config?: Partial<RetrievalConfig>): Promise<RetrievalConfig> {
  if (config) {
    Object.assign(DEFAULT_CONFIG.qdrant, config.qdrant ?? {});
    Object.assign(DEFAULT_CONFIG.turbovec, config.turbovec ?? {});
    Object.assign(DEFAULT_CONFIG.goRetrieval, config.goRetrieval ?? {});
    Object.assign(DEFAULT_CONFIG.postgres, config.postgres ?? {});
    Object.assign(DEFAULT_CONFIG.ollamaEmbedding, config.ollamaEmbedding ?? {});
    Object.assign(DEFAULT_CONFIG.llamaServer, config.llamaServer ?? {});
  }

  unifiedRetrievalRuntimeInitialized = true;
  return DEFAULT_CONFIG;
}

const RRF_CONSTANT_K = 60;
const RRF_LANE_WEIGHTS = {
  dense_vector: 1.0,
  turbovec: 0.8,
  lexical: 0.6
} as const;

function buildQdrantFilter(filters?: SearchFilter): Record<string, unknown> | undefined {
  if (!filters) return undefined;

  const must: Record<string, unknown>[] = [];

  if (filters.source_ref) {
    must.push({ key: 'source_ref', match: { value: filters.source_ref } });
  }

  if (filters.source_ref_pattern) {
    must.push({ key: 'source_ref', match: { text: filters.source_ref_pattern } });
  }

  if (filters.directory_path) {
    must.push({ key: 'directory_path', match: { text: filters.directory_path } });
  }

  if (filters.feature_ids?.length) {
    must.push({ key: 'feature_id', match: { any: filters.feature_ids } });
  }

  if (filters.kmeans_cluster_ids?.length) {
    must.push({ key: 'kmeans_cluster_id', match: { any: filters.kmeans_cluster_ids } });
  }

  if (filters.som_row !== undefined) {
    must.push({ key: 'som_row', match: { value: filters.som_row } });
  }

  if (filters.som_col !== undefined) {
    must.push({ key: 'som_col', match: { value: filters.som_col } });
  }

  if (filters.packet_type) {
    must.push({ key: 'packet_type', match: { value: filters.packet_type } });
  }

  if (filters.language) {
    must.push({ key: 'language', match: { value: filters.language } });
  }

  if (filters.file_extension) {
    must.push({ key: 'file_extension', match: { value: filters.file_extension } });
  }

  if (filters.domain_class) {
    must.push({ key: 'domain_class', match: { value: filters.domain_class } });
  }

  if (filters.jsonb_contains) {
    must.push({ key: 'metadata', match: { value: filters.jsonb_contains } });
  }

  return must.length > 0 ? { must } : undefined;
}

/**
 * STAGE 1: Generate 768-dim embedding via embeddinggemma
 */
async function generateEmbedding(query: string, config: RetrievalConfig): Promise<number[]> {
  const startTime = Date.now();
  try {
    // EMBED-CALLER-CONVERGENCE-01: recipe stays the caller's explicit raw query (unprompted_legacy,
    // unchanged); the provider and host/port stay pinned to this config, so the backend is
    // unchanged. Transport shape, the 30 s timeout, and vector validation are now shared.
    const result = await executeProviderEmbeddingV1({
      text: query,
      mode: 'unprompted_legacy',
      provider: { provider: 'ollama', baseUrl: `http://${config.ollamaEmbedding.host}:${config.ollamaEmbedding.port}`, modelId: 'embeddinggemma:latest' }
    });
    return result.embedding;
  } catch (err) {
    console.error('Embedding stage failed:', err);
    throw err;
  }
}

/**
 * STAGE 1.5: Rust N-API optional GPU-accelerated search
 * Tries native module search; falls back to Qdrant if unavailable or errored.
 */
async function rustNapiSearch(
  queryVector: Float32Array,
  filters?: SearchFilter,
  limit: number = 20
): Promise<Array<{ id: string; score: number; payload: any }> | null> {
  try {
    const backend = createCodebaseSearchBackendFromEnv();
    if (backend.kind !== 'rust_napi') {
      return null; // Rust backend not enabled
    }

    const result: SearchBackendResult = await backend.search({
      queryVector,
      vectorName: 'dense_768',
      limit,
      candidateMultiplier: 1,
      includePayload: true,
      filter: filters ? {
        workspaceRevision: filters.workspace_revision,
        packetKeys: filters.packet_keys,
        featureIds: filters.feature_ids,
        sourceRefPrefixes: filters.source_ref_pattern ? [filters.source_ref_pattern] : undefined,
        artifactKinds: filters.artifact_kinds,
        domainIds: filters.domain_ids
      } : undefined
    });

    if (result.warnings?.length) {
      console.warn('Rust N-API warnings:', result.warnings);
    }

    return result.candidates.map((c) => ({
      id: c.candidateId,
      score: c.rawScore,
      payload: {
        packet_key: c.packetKey,
        source_ref: c.sourceRef,
        feature_id: c.featureId,
        tree_node_id: c.treeNodeId,
        content_hash: c.contentHash,
        artifact_kind: c.payload?.artifactKind,
        domain_ids: c.payload?.domainIds,
        backend: 'rust_napi',
        rust_distance: c.distance,
        rust_rank: result.candidates.indexOf(c) + 1
      }
    }));
  } catch (err) {
    console.warn('Rust N-API search failed, falling back to Qdrant:', err);
    return null; // Fallback to Qdrant
  }
}

/**
 * STAGE 2: Qdrant named-vector search + RRF fusion
 */
async function qdrantSearch(
  queryVectors: QueryVectorBundle,
  config: RetrievalConfig,
  useRRF: boolean,
  useLexical: boolean,
  filters?: SearchFilter,
  retrievalTier?: SearchTier,
  limitOverride?: number,
): Promise<Array<{ id: string; score: number; payload: any }>> {
  const startTime = Date.now();
  try {
    const filter = buildQdrantFilter(filters);
    const limit = limitOverride ?? filters?.per_lane_limit ?? 20;
    // Fail-closed: the semantic lane is 768-dim only. No legacy 384 collection fallback.
    resolveSemanticLane();
    const collections = [CANONICAL_QDRANT_COLLECTION];

    const denseHitsById = new Map<string, { id: string; score: number; payload: any }>();

    const collectionRuns = await Promise.allSettled(collections.map(async (collection) => {
      const queryVector = queryVectors.dense768?.vector;

      if (!queryVector || queryVector.length === 0) {
        throw new Error(`Missing query vector for collection ${collection}`);
      }
      assertSemantic768(Array.from(queryVector));

      const denseRes = await fetch(
        `http://${config.qdrant.host}:${config.qdrant.port}/collections/${collection}/points/query`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: Array.from(queryVector),
            using: 'content',
            limit,
            // Request only the bounded payload needed for identity and display. In particular,
            // do not allow arbitrary projection payload to become a ranking contract.
            with_payload: [
              'packet_key',
              'source_ref',
              'source_revision',
              'workspace_revision',
              'symbol_version_id',
              'relative_path'
            ],
            with_vector: false,
            filter,
            score_threshold: 0.3
          })
        }
      );

      if (!denseRes.ok) throw new Error(`Qdrant search failed for ${collection}: ${denseRes.status}`);
       const denseData = await denseRes.json() as { result?: { points?: Array<{ id: string; score: number; payload: any }> } };
       const denseHits = denseData.result?.points || [];

      for (const [idx, hit] of denseHits.entries()) {
        const existing = denseHitsById.get(hit.id);
        const projected = {
          ...hit,
          payload: { ...hit.payload, qdrant_rank: idx + 1, qdrant_collection: collection }
        };
        if (!existing || hit.score > existing.score) {
          denseHitsById.set(hit.id, projected);
        }
      }
    }));

    const fulfilled = collectionRuns.filter((run): run is PromiseFulfilledResult<void> => run.status === 'fulfilled');
    if (fulfilled.length === 0 && denseHitsById.size === 0) {
      throw new Error('Qdrant search failed for all adaptive collections');
    }

    return Array.from(denseHitsById.values()).sort((a, b) => b.score - a.score).slice(0, limit);
  } catch (err) {
    console.error('Qdrant search failed:', err);
    throw err;
  }
}

/**
 * STAGE 2.5: rg-pool lexical search (BM25-like via ripgrep)
 * Provides 0.20 weight for lexical signal in RRF blend
 */
async function rgPoolLexicalSearch(
  query: string,
  config: RetrievalConfig,
  limit: number = 10,
  filters?: SearchFilter,
  onFailure?: (message: string) => void
): Promise<Array<{ id: string; file: string; line: number; score: number; rank: number }>> {
  const startTime = Date.now();
  try {
    const pool = getRgPool();
    const results = await pool.search({
      query: filters?.keywords?.join(' ') || query,
      type: 'ts',
      limit: filters?.per_lane_limit ?? limit,
      cwd: process.cwd()
    });

    return results.map((r, idx) => ({
      id: `${r.file}:${r.line}`,
      file: r.file,
      line: r.line,
      score: 1.0 - (idx / Math.max(results.length, 1)),
      rank: idx + 1
    }));
  } catch (err) {
    console.error('rg-pool lexical search failed:', err);
    onFailure?.(err instanceof Error ? err.message : String(err));
    return [];
  }
}

/** Typed lexical lane: a failed ripgrep run is UNAVAILABLE, never an OK lane with zero hits. */
export async function rgPoolLexicalLaneV1(
  query: string,
  config: RetrievalConfig,
  limit: number = 10,
  filters?: SearchFilter
): Promise<LexicalLaneResultV1> {
  const effectiveQuery = filters?.keywords?.join(' ') || query;
  if (!effectiveQuery.trim()) return { status: 'UNAVAILABLE', reason: 'INVALID_QUERY', hits: [] };
  let failure: string | null = null;
  const hits = await rgPoolLexicalSearch(query, config, limit, filters, (message) => {
    failure = message;
  });
  const failureMessage = failure as string | null;
  if (failureMessage !== null) {
    const detail: string = failureMessage;
    const reason = /rg binary not found|ENOENT/i.test(detail) ? 'RG_NOT_FOUND' : 'RG_EXEC_FAILED';
    return { status: 'UNAVAILABLE', reason, detail, hits: [] };
  }
  return { status: 'OK', hits };
}

/**
 * STAGE 3: TurboVec 768→64 transform + ANN prefilter
 */
async function turboVecPrefilter(
  embedding: number[],
  config: RetrievalConfig,
  limit: number = 10,
  filters?: SearchFilter
): Promise<Array<{ id: string; score: number; rank: number; cluster: number; identity?: TurboVecCandidateIdentity }>> {
  try {
    // Keep the existing TurboVec owner as the only sidecar client. The 64D input
    // projection preserves this legacy caller's query shape; returned identity is
    // carried as advisory provenance and is never promoted to a fusion envelope here.
    const result: TurboVecSearchResult = await turbovecSearch(embedding.slice(0, 64), {
      topK: filters?.per_lane_limit ?? limit,
      timeoutMs: 300,
      baseUrl: `http://${config.turbovec.host}:${config.turbovec.port}`,
      useGrpc: false,
    });
    return result.candidates.map((candidate, idx) => ({
      id: candidate.id,
      score: candidate.score,
      rank: idx + 1,
      cluster: candidate.cluster,
      ...(candidate.identity ? { identity: candidate.identity } : {}),
    }));
  } catch (err) {
    console.error('TurboVec prefilter failed:', err);
    throw err;
  }
}

/**
 * STAGE 2 (executor): Postgres pgvector dense search, READ ONLY. Postgres is canonical truth, so this executor returns the canonical
 * codebase_chunk_index.id and revision columns directly instead of relying on a Qdrant id mapping. Same lane as qdrantSearch (lane != executor); never a second vote.
 * One representation only: semantic_768 = content_embedding_768 (raw vector). The older halfvec column content_embedding uses a different recipe and row population, so
 * cosine scores from the two are not interchangeable and are never merged here; it would be a separate executor if ever enabled. Uses the verified HNSW index idx_codebase_chunk_content_embedding_768_hnsw (vector_cosine_ops, m=16, ef_construction=64).
 * Uses the shared repository pool (no per-query Pool). Filters this executor cannot honour fail the lane instead of being silently dropped.
 * packet_key is attached only when exactly one atlas_packets row exists for the source_ref; that binding is source_ref-only and NOT revision-qualified
 * (atlas_packets.chunk_id is a different id space: 0 of codebase_chunk_index.id match), so it is labelled packet_binding=SOURCE_REF_UNIQUE.
 * Preferred binding: atlas_packet_chunk_lineage (chunk_row_id = codebase_chunk_index.id, revision_status PROVEN) supplies the exact packet_key, source_revision and
 * evidence_refs (packet_binding=LINEAGE_PROVEN); the bridge covers only the chunks it contains, the rest keep the weaker binding.
 */
const PGVECTOR_EXECUTOR_CAVEAT =
  'SEMANTIC_768_COLUMN_content_embedding_768_EXACT_SCAN: single representation, query recipe parity unproven; content_embedding (halfvec, other recipe) is not merged';

const EG2_EXECUTOR_CAVEAT =
  'EG2_PARTIAL_COVERAGE: searches codebase_chunk_eg2_embeddings only; chunks without an EG2 vector are not reachable by this lane and recall is unmeasured';

/** The trusted workspace revision from the single resolver owner; null (never a guess) when no operator pin is set. */
async function readAdmittedWorkspaceRevision(): Promise<string | null> {
  return (await resolveTrustedWorkspaceAuthorityV1()).workspaceRevision;
}

/** Bridge and binding must agree on source_revision; a disagreement attaches no revision rather than choosing one. */
function revisionConflict(r: any): boolean {
  const sourceRevisions = [r.source_revision, r.lineage_source_revision, r.binding_source_revision]
    .filter((value): value is string => typeof value === 'string' && value.length > 0);
  const workspaceRevisions = [r.workspace_revision, r.binding_workspace_revision]
    .filter((value): value is string => typeof value === 'string' && value.length > 0);
  return new Set(sourceRevisions).size > 1 || new Set(workspaceRevisions).size > 1;
}

function buildCanonicalFusionIdentityV1(input: {
  candidateId?: string | null;
  packetKey?: string | null;
  sourceRef?: string | null;
  sourceRevision?: string | null;
  workspaceRevision?: string | null;
  representationRevision?: string | number | null;
  revisionBinding?: string | null;
  representationId?: string | null;
}): FusionIdentityEnvelopeV1 | undefined {
  const candidateId = input.candidateId?.trim();
  const sourceRef = input.sourceRef?.trim();
  const sourceRevision = input.sourceRevision?.trim();
  const workspaceRevision = input.workspaceRevision?.trim();
  const representationRevision = input.representationRevision == null ? '' : String(input.representationRevision).trim();
  if (!candidateId || !sourceRef || !sourceRevision || !workspaceRevision || !representationRevision || input.revisionBinding !== 'EXACT_BINDING') return undefined;
  return {
    canonicalId: candidateId,
    chunkId: candidateId,
    packetKey: input.packetKey?.trim() || null,
    sourceRef,
    sourceRevision,
    workspaceRevision,
    representationId: input.representationId || 'semantic_768',
    representationRevision,
    identityResolutionSource: 'POSTGRES_CANONICAL_WORKSPACE_BINDING_V1',
  };
}

async function postgresPgvectorSearch(
  queryVector: Float32Array,
  _config: RetrievalConfig,
  filters: SearchFilter | undefined,
  limit: number,
  useEg2: boolean,
): Promise<Array<{ id: string; score: number; payload: any }>> {
  if (queryVector.length !== 768 || Array.from(queryVector).some((x) => !Number.isFinite(x))) throw new Error('QUERY_VECTOR_INVALID');
  const unsupported = Object.entries(filters ?? {}).filter(([k, v]) => v != null && !(Array.isArray(v) && v.length === 0) && !['source_ref_pattern', 'per_lane_limit', 'keywords', 'keyword_variants'].includes(k));
  if (unsupported.length) throw new Error(`PGVECTOR_FILTER_UNSUPPORTED:${unsupported.map(([k]) => k).join(',')}`);
  const refPrefix = filters?.source_ref_pattern ? `${String(filters.source_ref_pattern).replace(/[%_\\]/g, '\\$&')}%` : null;
  const vec = `[${Array.from(queryVector).join(',')}]`;
  const n = Math.min(Math.max(limit, 1), 50);
  // Lazy import: the shared pool owner is only loaded when this executor runs, so the orchestrator stays importable without app DB env.
  const { pool } = await import('$lib/server/db/client.js');
  // representation_id and model_revision are literals so the planner can use the partial HNSW index.
  const top = useEg2
    ? `SELECT c.id, c.relative_path, c.symbol, c.kind, c.source_ref, c.file_content_hash, c.source_revision, c.workspace_revision, e.model_revision AS representation_revision, 1 - (e.embedding <=> $1::halfvec(768)) AS cosine
           FROM codebase_chunk_eg2_embeddings e JOIN codebase_chunk_index c ON c.id = e.source_id
          WHERE e.representation_id = '${EG2_CODEBASE_REPRESENTATION_ID}' AND e.model_revision = '${EG2_STORED_MODEL_REVISION}' AND ($3::text IS NULL OR c.source_ref LIKE $3 ESCAPE '\\')
          ORDER BY e.embedding <=> $1::halfvec(768) LIMIT $2`
    : `SELECT id, relative_path, symbol, kind, source_ref, file_content_hash, source_revision, workspace_revision, representation_revision, 1 - (content_embedding_768 <=> $1::vector(768)) AS cosine
           FROM codebase_chunk_index
          WHERE content_embedding_768 IS NOT NULL AND ($3::text IS NULL OR source_ref LIKE $3 ESCAPE '\\')
          ORDER BY content_embedding_768 <=> $1::vector(768), id LIMIT $2`;
  const admittedWorkspace = await readAdmittedWorkspaceRevision();
  const client = await pool.connect();
  let merged: any[] = [];
  try {
    await client.query('BEGIN READ ONLY');
    await client.query('SET LOCAL hnsw.ef_search = 40');
    if (useEg2 && refPrefix) await client.query("SET LOCAL hnsw.iterative_scan = 'relaxed_order'");
    const res = await client.query(
      `WITH top AS (
         ${top})
       SELECT t.*, l.packet_key AS lineage_packet_key, l.source_revision AS lineage_source_revision, l.evidence_refs AS lineage_evidence_refs,
              b.workspace_revision AS binding_workspace_revision, b.source_revision AS binding_source_revision
         FROM top t LEFT JOIN atlas_packet_chunk_lineage l ON l.chunk_row_id = t.id AND l.revision_status = 'PROVEN'
         LEFT JOIN atlas_workspace_source_bindings b ON $4::text IS NOT NULL AND b.workspace_revision = $4 AND b.canonical_source_ref = t.source_ref AND b.content_digest = t.file_content_hash
        ORDER BY t.cosine DESC`,
      [vec, n, refPrefix, admittedWorkspace],
    );
    await client.query('COMMIT');
    merged = res.rows as any[];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  const refs = [...new Set(merged.filter((r) => !r.lineage_packet_key).map((r) => r.source_ref).filter(Boolean))];
  const packetByRef = new Map<string, string | null>();
  if (refs.length) {
    const pk = await pool.query(`SELECT source_ref, min(packet_key) AS packet_key, count(*)::int AS n FROM atlas_packets WHERE source_ref = ANY($1::text[]) GROUP BY source_ref`, [refs]);
    for (const p of pk.rows) packetByRef.set(p.source_ref, p.n === 1 ? p.packet_key : null);
  }
  return merged.map((r, idx) => ({
    id: String(r.id), score: Number(r.cosine),
      payload: { candidate_id: String(r.id), packet_key: r.lineage_packet_key ?? packetByRef.get(r.source_ref) ?? undefined, source_ref: r.source_ref ?? undefined, source_revision: revisionConflict(r) ? undefined : (r.source_revision ?? r.lineage_source_revision ?? r.binding_source_revision ?? undefined),
      evidence_refs: Array.isArray(r.lineage_evidence_refs) ? r.lineage_evidence_refs.map(String) : undefined,
      workspace_revision: revisionConflict(r) ? undefined : (r.binding_workspace_revision ?? undefined), revision_binding: revisionConflict(r) ? 'REVISION_CONFLICT' : r.binding_workspace_revision ? 'EXACT_BINDING' : 'NONE', representation_id: useEg2 ? EG2_CODEBASE_REPRESENTATION_ID : 'semantic_768', representation_revision: r.representation_revision ?? undefined, relative_path: r.relative_path, symbol: r.symbol, kind: r.kind,
      backend: 'postgres_pgvector', embedding_column: useEg2 ? 'codebase_chunk_eg2_embeddings.embedding' : 'content_embedding_768', packet_binding: r.lineage_packet_key ? 'LINEAGE_PROVEN' : packetByRef.get(r.source_ref) ? 'SOURCE_REF_UNIQUE' : 'NONE', pgvector_rank: idx + 1 },
  }));
}

/**
 * STAGE 4: Postgres truth join
 * Merge Qdrant results with canonical Postgres metadata
 */
async function postgresJoin(
  qdrantIds: string[],
  config: RetrievalConfig
): Promise<Map<string, CanonicalFusionBindingV1>> {
  if (qdrantIds.length === 0) return new Map();
  if (!config.postgres.password) {
    // No credential in source: an unconfigured join is an explicit failure, never a guess.
    throw new Error('POSTGRES_ENRICHMENT_UNAVAILABLE:POSTGRES_PASSWORD');
  }
  const pool = new Pool(config.postgres);
  try {
    const admittedWorkspace = await readAdmittedWorkspaceRevision();
    const client = await pool.connect();
    let rows: any[] = [];
    try {
      await client.query('BEGIN READ ONLY');
      const res = await client.query(
        `SELECT c.id, c.qdrant_id, c.relative_path, c.symbol, c.kind, c.source_ref,
                c.source_revision, c.workspace_revision, c.representation_revision,
                l.packet_key AS lineage_packet_key, l.source_revision AS lineage_source_revision,
                l.evidence_refs AS lineage_evidence_refs,
                b.workspace_revision AS binding_workspace_revision, b.source_revision AS binding_source_revision,
                count(*) OVER (PARTITION BY c.qdrant_id) AS qdrant_match_count
           FROM public.codebase_chunk_index c
           LEFT JOIN public.atlas_packet_chunk_lineage l
             ON l.chunk_row_id = c.id AND l.revision_status = 'PROVEN'
           LEFT JOIN public.atlas_workspace_source_bindings b
             ON $2::text IS NOT NULL AND b.workspace_revision = $2
            AND b.canonical_source_ref = c.source_ref AND b.content_digest = c.file_content_hash
          WHERE c.qdrant_id = ANY($1::text[])`,
        [qdrantIds.map((id) => String(id)), admittedWorkspace],
      );
      rows = res.rows as any[];
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    const map = new Map<string, CanonicalFusionBindingV1>();
    for (const row of rows) {
      const id = String(row.qdrant_id ?? '');
      if (!id || Number(row.qdrant_match_count) !== 1) continue;
      const conflict = revisionConflict(row);
      const sourceRevision = conflict ? null : (row.source_revision ?? row.lineage_source_revision ?? row.binding_source_revision ?? null);
      const workspaceRevision = conflict ? null : (row.binding_workspace_revision ?? null);
      const packetKey = row.lineage_packet_key ?? null;
      const fusionIdentity = buildCanonicalFusionIdentityV1({
        candidateId: String(row.id), packetKey, sourceRef: row.source_ref,
        sourceRevision, workspaceRevision, representationRevision: row.representation_revision,
        revisionBinding: conflict ? 'REVISION_CONFLICT' : row.binding_workspace_revision ? 'EXACT_BINDING' : 'NONE',
      });
      const binding: CanonicalFusionBindingV1 = {
        candidateId: String(row.id), qdrantPointId: id,
        relative_path: String(row.relative_path ?? ''), symbol: String(row.symbol ?? ''), kind: String(row.kind ?? ''),
        packetKey: typeof packetKey === 'string' ? packetKey : null,
        sourceRef: typeof row.source_ref === 'string' ? row.source_ref : null,
        sourceRevision: typeof sourceRevision === 'string' ? sourceRevision : null,
        workspaceRevision: typeof workspaceRevision === 'string' ? workspaceRevision : null,
        representationRevision: row.representation_revision == null ? null : String(row.representation_revision),
        evidenceRefs: Array.isArray(row.lineage_evidence_refs) ? row.lineage_evidence_refs.map(String) : null,
        revisionBinding: conflict ? 'REVISION_CONFLICT' : row.binding_workspace_revision ? 'EXACT_BINDING' : 'NONE',
        packetBinding: row.lineage_packet_key ? 'LINEAGE_PROVEN' : 'NONE',
        ...(fusionIdentity ? { fusionIdentity } : {}),
      };
      map.set(id, binding);
      map.set(binding.candidateId, binding);
    }
    return map;
  } catch (err) {
    console.error('Postgres join failed:', err);
    throw err;
  } finally {
    pool.end().catch(() => {});
  }
}

/**
 * STAGE 5: Unified ranking + scoring
 * Combine all ranks using weighted formula:
 * score = 0.30·qdrant + 0.20·turbovec + 0.20·rg_lexical + 0.15·ast + 0.10·postgres + 0.05·freshness
 */
function laneContribution(rank: number, laneWeight: number): number {
  return laneWeight / (RRF_CONSTANT_K + rank);
}

function buildRrfLaneMap(
  qdrantHits: Array<{ id: string; score: number; payload: any }>,
  turboVecHits: Array<{ id: string; score: number; rank: number; cluster?: number; identity?: TurboVecCandidateIdentity }>,
  rgLexicalHits: Array<{ id: string; file: string; line: number; score: number; rank: number }>,
  postgresMap: Map<string, CanonicalFusionBindingV1>,
): Map<string, Array<{ id: string; rrfContribution: number; rank: number; metadata?: Record<string, unknown>; text?: string }>> {
  const laneMap = new Map<string, Array<{
    id: string;
    rrfContribution: number;
    rank: number;
    metadata?: Record<string, unknown>;
    text?: string;
    logicalLane: string;
    executorId: string;
  }>>();

  const denseHits = qdrantHits.map((hit, idx) => {
    const rank = idx + 1;
    return {
      id: hit.id,
      rank,
      rrfContribution: laneContribution(rank, RRF_LANE_WEIGHTS.dense_vector),
      logicalLane: 'semantic',
      executorId: 'qdrant_dense',
      ...(postgresMap.get(hit.id)?.fusionIdentity ? { identityEnvelope: postgresMap.get(hit.id)!.fusionIdentity } : {}),
      metadata: { source: 'qdrant_dense', score: hit.score, payload: hit.payload },
      text: hit.payload?.relative_path ?? hit.payload?.source_ref ?? hit.id,
    };
  });

  const turboHits = turboVecHits.map((hit) => ({
    id: hit.id,
    rank: hit.rank,
    rrfContribution: laneContribution(hit.rank, RRF_LANE_WEIGHTS.turbovec),
    logicalLane: 'semantic',
    executorId: 'turbovec',
    ...(postgresMap.get(hit.id)?.fusionIdentity ? { identityEnvelope: postgresMap.get(hit.id)!.fusionIdentity } : {}),
    metadata: {
      source: 'turbovec',
      score: hit.score,
      ...(hit.cluster !== undefined ? { cluster: hit.cluster } : {}),
      ...(hit.identity ? { turboVecIdentity: hit.identity } : {}),
    },
  }));

  // Keep executor streams separate here. combineRRFLanes can collapse them only when
  // both carry the same complete revision-qualified identity envelope.
  laneMap.set('qdrant_dense', denseHits);
  laneMap.set('turbovec', turboHits);

  laneMap.set(
    'lexical',
    rgLexicalHits.map((hit) => ({
      id: hit.id,
      rank: hit.rank,
      rrfContribution: laneContribution(hit.rank, RRF_LANE_WEIGHTS.lexical),
      logicalLane: 'lexical',
      executorId: 'rg_pool',
      metadata: { source: 'rg_pool', score: hit.score, file: hit.file, line: hit.line },
      text: `${hit.file}:${hit.line}`
    }))
  );

  return laneMap;
}

export function rankCandidates(
  qdrantHits: Array<{ id: string; score: number; payload: any }>,
  turboVecHits: Array<{ id: string; score: number; rank: number; cluster?: number; identity?: TurboVecCandidateIdentity }>,
  rgLexicalHits: Array<{ id: string; file: string; line: number; score: number; rank: number }>,
  postgresMap: Map<string, any>,
  resultLimit = 10,
): RankedCandidate[] {
  const combined = combineRRFLanes(buildRrfLaneMap(qdrantHits, turboVecHits, rgLexicalHits, postgresMap as Map<string, CanonicalFusionBindingV1>));
  const qdrantById = new Map(qdrantHits.map((hit) => [hit.id, hit]));
  const qdrantRankById = new Map(qdrantHits.map((hit, index) => [hit.id, index + 1]));
  const turboVecRankById = new Map(turboVecHits.map((hit) => [hit.id, hit.rank]));

  return combined
    .map((result) => {
      const localId = result.sourceId ?? result.id;
      const pgData = postgresMap.get(localId) ?? (result.identityEnvelope ? postgresMap.get(result.identityEnvelope.canonicalId) : undefined);
      const qdrantId = result.executorId === 'qdrant_dense' ? localId : pgData?.qdrantPointId;
      const qdrant = qdrantId == null ? undefined : qdrantById.get(String(qdrantId));
      const payload = qdrant?.payload ?? {};
      const metadataFile = typeof result.metadata?.file === 'string' ? result.metadata.file : undefined;
      const metadataSymbol = typeof result.metadata?.symbol === 'string' ? result.metadata.symbol : undefined;
      const metadataKind = typeof result.metadata?.kind === 'string' ? result.metadata.kind : undefined;
      const turboVecIdentity = result.executorId === 'turbovec' && result.metadata?.turboVecIdentity &&
        typeof result.metadata.turboVecIdentity === 'object'
        ? result.metadata.turboVecIdentity as TurboVecCandidateIdentity
        : undefined;
      const packetKey = result.identityEnvelope
        ? (result.identityEnvelope.packetKey ?? undefined)
        : (typeof payload.packet_key === 'string' && payload.packet_key.length > 0
          ? payload.packet_key
          : typeof payload.packetKey === 'string' && payload.packetKey.length > 0 ? payload.packetKey : undefined);
      const sourceRef = result.identityEnvelope
        ? result.identityEnvelope.sourceRef
        : (typeof payload.source_ref === 'string' && payload.source_ref.length > 0
          ? payload.source_ref
          : typeof payload.sourceRef === 'string' && payload.sourceRef.length > 0 ? payload.sourceRef : undefined);
      const sourceRevision = result.identityEnvelope
        ? result.identityEnvelope.sourceRevision
        : (typeof payload.source_revision === 'string' && payload.source_revision.length > 0
          ? payload.source_revision
          : typeof payload.sourceRevision === 'string' && payload.sourceRevision.length > 0 ? payload.sourceRevision : undefined);
      const workspaceRevision = result.identityEnvelope
        ? result.identityEnvelope.workspaceRevision
        : (typeof payload.workspace_revision === 'string' && payload.workspace_revision.length > 0
          ? payload.workspace_revision
          : typeof payload.workspaceRevision === 'string' && payload.workspaceRevision.length > 0 ? payload.workspaceRevision : undefined);
      const symbolVersionId = typeof payload.symbol_version_id === 'string' && payload.symbol_version_id.length > 0
        ? payload.symbol_version_id
        : typeof payload.symbolVersionId === 'string' && payload.symbolVersionId.length > 0
          ? payload.symbolVersionId
          : null;
      const missingFields = (['packetKey', 'sourceRef', 'sourceRevision', 'workspaceRevision'] as const)
        .filter(field => ({ packetKey, sourceRef, sourceRevision, workspaceRevision }[field] == null));
      const fromPostgres = Boolean(result.identityEnvelope) || payload.backend === 'postgres_pgvector';
      const qdrantPointId = pgData?.qdrantPointId ?? (payload.backend === 'postgres_pgvector' ? null : (qdrant?.id ?? null));
      const candidateId = result.identityEnvelope?.canonicalId ?? (typeof pgData?.candidateId === 'string' && pgData.candidateId.length > 0
        ? pgData.candidateId
        : null);
      const identity: CandidateIdentityV1 = {
        candidateId,
        qdrantPointId,
        packetKey: packetKey ?? null,
        sourceRef: sourceRef ?? null,
        sourceRevision: sourceRevision ?? null,
        workspaceRevision: workspaceRevision ?? null,
        symbolVersionId,
        evidenceRefs: pgData?.evidenceRefs ?? (Array.isArray(payload.evidence_refs) ? payload.evidence_refs : null),
        packetBinding: fromPostgres ? (pgData?.packetBinding ?? payload.packet_binding ?? 'NONE') : undefined,
        revisionBinding: fromPostgres ? (pgData?.revisionBinding ?? payload.revision_binding ?? 'NONE') : undefined,
        identitySource: fromPostgres ? 'POSTGRES_CANONICAL_V1' : qdrant ? 'QDRANT_PAYLOAD_V1' : 'NOT_AVAILABLE',
        missingFields,
      };
      const breakdown = new Map(result.rrfBreakdown.map((item) => [item.lane, item.contribution]));

      return {
        id: result.identityEnvelope?.canonicalId ?? result.id,
        identity,
        ...(candidateId ? { candidateId } : {}),
        ...(turboVecIdentity ? {
          executorProvenance: {
            executor: 'turbovec' as const,
            authority: 'PROPOSAL_ONLY' as const,
            fusionEligibility: 'UNQUALIFIED' as const,
            identity: turboVecIdentity,
          },
        } : {}),
        qdrantPointId,
        packetKey,
        sourceRef,
        sourceRevision,
        workspaceRevision,
        score: result.finalScore,
        path: pgData?.relative_path ?? metadataFile ?? 'N/A',
        symbol: pgData?.symbol ?? metadataSymbol ?? 'N/A',
        kind: pgData?.kind ?? metadataKind ?? 'N/A',
        rg_matches: breakdown.has('lexical') ? 1 : 0,
        ranks: {
          qdrant_dense: qdrant ? qdrantRankById.get(String(qdrantId)) : undefined,
          turbovec: result.identityEnvelope
            ? turboVecRankById.get(result.identityEnvelope.canonicalId)
            : (result.executorId === 'turbovec' ? turboVecRankById.get(localId) : undefined),
          rg_lexical: result.executorId === 'rg_pool' ? breakdown.get('lexical') : undefined
        }
      } satisfies RankedCandidate;
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, resultLimit);
}

/** Apply the opt-in candidate-side latent pass without fabricating identity for incomplete hits. */
export async function applyConfiguredLatent256Dedup(
  ranked: readonly RankedCandidate[],
  config: RetrievalConfig['latent256Dedup'],
): Promise<RankedCandidate[]> {
  if (!config?.enabled) return [...ranked];

  const dedupCandidates = ranked
    .filter((candidate): candidate is RankedCandidate & {
      candidateId: string;
      packetKey: string;
      sourceRef: string;
      identity: CandidateIdentityV1 & { candidateId: string };
    } =>
      typeof candidate.identity.candidateId === 'string' && candidate.identity.candidateId.length > 0 &&
      typeof candidate.packetKey === 'string' && candidate.packetKey.length > 0 &&
      typeof candidate.sourceRef === 'string' && candidate.sourceRef.length > 0)
    .map(candidate => ({
      candidateId: candidate.identity.candidateId,
      packetKey: candidate.packetKey,
      sourceRef: candidate.sourceRef,
      relevanceScore: candidate.score,
    }));
  // The opt-in pass cannot safely satisfy finalK without enough exact canonical IDs.
  // Preserve the production-ranked result unchanged rather than shrinking it or
  // allowing candidatePoolK < finalK to reach the selector.
  if (dedupCandidates.length < config.finalK) return [...ranked];
  const dedupResult = await selectDiverseCandidates({
    candidates: dedupCandidates,
    finalK: config.finalK,
    candidatePoolK: Math.min(config.candidatePoolK, dedupCandidates.length),
    threshold: config.threshold,
    checkpointRevision: config.checkpointRevision,
    candidateSnapshotRevision: config.candidateSnapshotRevision,
    representationRevision: config.representationRevision,
    provider: config.provider,
  });
  const survivorKeys = new Set(dedupResult.selected.map(candidate => candidate.packetKey));
  return ranked.filter(candidate =>
    !candidate.packetKey ||
    typeof candidate.identity.candidateId !== 'string' ||
    candidate.identity.candidateId.length === 0 ||
    survivorKeys.has(candidate.packetKey)
  );
}

/**
 * STAGE 6: LangExtract + configured llama-server summarization
 */
async function summarizeWithLlamaServer(
  candidates: RankedCandidate[],
  query: string,
  config: RetrievalConfig,
  options: { max_tokens?: number; temperature?: number } = {}
): Promise<SummarizationResult> {
  const startTime = Date.now();
  const maxTokens = options.max_tokens || 128;
  const temperature = options.temperature ?? 0.3;

  try {
    const context = candidates
      .slice(0, 5)
      .map((c) => `${c.path}::${c.symbol} (${c.kind})`)
      .join(', ');

    const prompt = `
Based on these code references: ${context}

Query: ${query}

Provide a 1-2 sentence summary of the relevant code structure and functionality.`;

    // Loaded lazily: runtime-contract throws at import when ROTORQUANT_MODEL_PATH is unset, which
    // must only affect synthesis, not importing or running retrieval.
    const { LLM_MODEL_ID } = await import('$lib/server/llm/runtime-contract.js');
    const res = await fetch(`http://${config.llamaServer.host}:${config.llamaServer.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: LLM_MODEL_ID,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: maxTokens,
        temperature,
        stream: false
      })
    });

    if (!res.ok) throw new Error(`llama-server synthesis failed: ${res.status}`);
    const data = await res.json() as { choices?: Array<{ message?: { content: string } }> };
    const summary = data.choices?.[0]?.message?.content || '';

    return {
      summary,
      extracted_entities: [], // Not wired: caller must invoke :8095/extract (LangExtract) separately
      key_relations: [], // Not wired: caller must invoke :8095/extract (LangExtract) separately
      confidence: 0.85,
      model: LLM_MODEL_ID,
      timing: Date.now() - startTime
    };
  } catch (err) {
    console.error('llama-server summarization failed:', err);
    throw err;
  }
}

export async function summarizeRetrievalCandidates(
  candidates: RankedCandidate[],
  query: string,
  config: RetrievalConfig = DEFAULT_CONFIG,
  options?: { max_tokens?: number; temperature?: number },
): Promise<SummarizationResult> {
  return summarizeWithLlamaServer(candidates, query, config, options);
}

const READ_STAGE_SUBSYSTEMS: Record<string, string> = {
  embedding: 'embedding',
  rust_napi: 'dense_search',
  qdrant_search: 'dense_search',
  rg_pool_lexical: 'lexical_search',
  turbovec_prefilter: 'turbovec',
  postgres_join: 'postgres',
  parent_atlas_enrichment: 'postgres',
  latent256_candidate_dedup: 'latent256',
};

function buildRetrievalReadReceipt(stages: string[], mode: QueryExecutionModeV1): ReadOnlySideEffectReceiptV1 {
  const builder = createReadOnlySideEffectReceiptBuilderV1(mode);
  for (const stage of stages) {
    const subsystem = READ_STAGE_SUBSYSTEMS[stage];
    if (!subsystem) continue;
    builder.record({ subsystem, operation: stage, reads: 1, attemptedWrites: 0, committedWrites: 0, suppressionReason: null });
  }
  return builder.build();
}

/**
 * MAIN ORCHESTRATOR: Execute complete retrieval + summarization pipeline
 */
export async function executeUnifiedRetrieval(
  request: RetrievalRequest,
  config: RetrievalConfig = DEFAULT_CONFIG
): Promise<RetrievalResult> {
  if (request.executionMode === 'MUTATING') {
    throw new Error('UNIFIED_RETRIEVAL_HAS_NO_MUTATING_MODE');
  }
  const executionMode: QueryExecutionModeV1 = request.executionMode ?? 'READ_ONLY';
  const totalStart = Date.now();
  const stages: string[] = [];
  let fallbackUsed = false;
  const retrievalTier =
    request.retrievalTier ??
    inferRetrievalTier({
      query: request.query,
      exactKeywords: request.filters?.keywords,
      expandedKeywords: request.filters?.keyword_variants
    });
  const latent256Config = config.latent256Dedup;
  if (latent256Config?.enabled && latent256Config.candidatePoolK < latent256Config.finalK) {
    throw new Error('latent256 candidatePoolK must be >= finalK when enabled');
  }
  const retrievalLimit = latent256Config?.enabled
    ? latent256Config.candidatePoolK
    : (request.limit ?? 20);

  try {
    // STAGE 1: Embedding — fail-closed on the canonical semantic_768 lane only.
    // No legacy 384 lane is ever requested or normalized to, regardless of
    // what the caller passes in `request.lanes`.
    resolveSemanticLane();
    let semanticLane: RetrievalLaneStatusV1 = { status: 'OK' };
    let queryVectors: QueryVectorBundle | null = null;
    let embedding: Float32Array | null = null;
    let queryEmbeddingEvidence: Semantic768QueryExecutionEvidence | null = null;
    let eg2QueryEvidence: Eg2CodeQueryEvidenceV1 | null = null;
    // EG1 is retired: unless the legacy switch is on, query with EG2 and search only EG2 vectors.
    const legacy = legacyEmbeddingEnabled();
    try {
      if (legacy) {
        const dense768 = await embedQueryForLane(request.query, 'dense_768');
        if (!dense768?.vector) throw new Error('Failed to generate query vector bundle');
        queryVectors = { dense384: null, dense768, latent64: null };
        embedding = dense768.vector;
        queryEmbeddingEvidence = dense768.semantic768ExecutionEvidence ?? null;
      } else {
        const { vector, ...evidence } = await embedEg2CodeQueryV1(request.query);
        embedding = vector;
        eg2QueryEvidence = evidence;
      }
    } catch (err) {
      // Availability failure: the semantic lane is marked unavailable and retrieval continues
      // with the remaining lanes. A returned vector of the wrong shape is a contract violation
      // and still throws below.
      const detail = err instanceof Error ? err.message : String(err);
      semanticLane = { status: 'UNAVAILABLE', reason: 'EMBEDDING_FAILED', detail };
      console.warn('Semantic lane unavailable (embedding failed):', detail);
      stages.push('embedding_unavailable');
    }
    if (embedding) {
      assertSemantic768(Array.from(embedding));
      stages.push('embedding');
    }

    // STAGE 1.5: Rust N-API (optional, fallback to Qdrant)
    let qdrantHits: Array<{ id: string; score: number; payload: any }> = [];
    // Semantic executor (same lane, one vote): Postgres pgvector by default because Qdrant projection is not finished; UNIFIED_SEMANTIC_EXECUTOR=qdrant restores the Qdrant/Rust path.
    // The Qdrant/Rust path holds EG1 vectors, so it is only reachable with the legacy switch.
    const semanticExecutor = legacy && process.env.UNIFIED_SEMANTIC_EXECUTOR === 'qdrant' ? 'qdrant' : 'postgres_pgvector';
    const pgMap = new Map<string, CanonicalFusionBindingV1>();
    if (embedding && semanticExecutor === 'postgres_pgvector') {
      try {
        qdrantHits = await postgresPgvectorSearch(embedding, config, request.filters, retrievalLimit, !legacy);
        for (const h of qdrantHits) {
          const payload = h.payload;
          const candidateId = typeof payload.candidate_id === 'string' ? payload.candidate_id : h.id;
          const fusionIdentity = buildCanonicalFusionIdentityV1({
            candidateId,
            packetKey: payload.packet_key,
            sourceRef: payload.source_ref,
            sourceRevision: payload.source_revision,
            workspaceRevision: payload.workspace_revision,
            representationRevision: payload.representation_revision,
            representationId: payload.representation_id,
            revisionBinding: payload.revision_binding,
          });
          const binding: CanonicalFusionBindingV1 = {
            candidateId,
            qdrantPointId: null,
            relative_path: String(payload.relative_path ?? ''),
            symbol: String(payload.symbol ?? ''),
            kind: String(payload.kind ?? ''),
            packetKey: typeof payload.packet_key === 'string' ? payload.packet_key : null,
            sourceRef: typeof payload.source_ref === 'string' ? payload.source_ref : null,
            sourceRevision: typeof payload.source_revision === 'string' ? payload.source_revision : null,
            workspaceRevision: typeof payload.workspace_revision === 'string' ? payload.workspace_revision : null,
            representationRevision: payload.representation_revision == null ? null : String(payload.representation_revision),
            evidenceRefs: Array.isArray(payload.evidence_refs) ? payload.evidence_refs.map(String) : null,
            revisionBinding: payload.revision_binding === 'EXACT_BINDING' ? 'EXACT_BINDING' : payload.revision_binding === 'REVISION_CONFLICT' ? 'REVISION_CONFLICT' : 'NONE',
            packetBinding: payload.packet_binding === 'LINEAGE_PROVEN' ? 'LINEAGE_PROVEN' : payload.packet_binding === 'SOURCE_REF_UNIQUE' ? 'SOURCE_REF_UNIQUE' : 'NONE',
            ...(fusionIdentity ? { fusionIdentity } : {}),
          };
          pgMap.set(h.id, binding);
          pgMap.set(candidateId, binding);
        }
        semanticLane = { status: 'OK', executor: 'postgres_pgvector', note: legacy ? PGVECTOR_EXECUTOR_CAVEAT : EG2_EXECUTOR_CAVEAT };
        stages.push('postgres_pgvector_search');
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        semanticLane = { status: 'UNAVAILABLE', reason: 'SEMANTIC_SEARCH_FAILED', detail };
        console.warn('Semantic lane unavailable (pgvector search failed):', detail);
        stages.push('semantic_search_unavailable');
        qdrantHits = [];
      }
    } else if (queryVectors && embedding) {
      try {
        const rustHits = await rustNapiSearch(embedding, request.filters, retrievalLimit);
        if (rustHits && rustHits.length > 0) {
          stages.push('rust_napi');
          qdrantHits = rustHits; // Use Rust results
        } else {
          qdrantHits = await qdrantSearch(
            queryVectors,
            config,
            request.useRRF ?? true,
            request.useLexical ?? false,
            request.filters,
            retrievalTier,
            retrievalLimit
          );
          stages.push('qdrant_search');
        }
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        semanticLane = { status: 'UNAVAILABLE', reason: 'SEMANTIC_SEARCH_FAILED', detail };
        console.warn('Semantic lane unavailable (dense search failed):', detail);
        stages.push('semantic_search_unavailable');
        qdrantHits = [];
      }
    }

    const qdrantIds = qdrantHits.map((h) => h.id);

    // STAGE 2.5: rg-pool lexical search (opt-in via useRgPool)
    let rgLexicalHits: Array<{ id: string; file: string; line: number; score: number; rank: number }> = [];
    let lexicalLane: RetrievalLaneStatusV1 = { status: 'DISABLED' };
    if (request.useRgPool ?? true) {
      const lexical = await rgPoolLexicalLaneV1(request.query, config, retrievalLimit, request.filters);
      rgLexicalHits = lexical.hits;
      // A failed lane is reported as unavailable, not as an executed lane with zero hits.
      if (lexical.status === 'OK') {
        lexicalLane = { status: 'OK' };
        stages.push('rg_pool_lexical');
      } else {
        lexicalLane = { status: 'UNAVAILABLE', reason: lexical.reason, detail: lexical.detail };
        stages.push('rg_pool_lexical_unavailable');
      }
    }

    // STAGE 3: TurboVec prefilter
    // TurboVec is an additive prefilter: an outage drops its votes and is recorded, it never aborts retrieval.
    let turboVecHits: Array<{ id: string; score: number; rank: number }> = [];
    // The TurboVec index is built from EG1 vectors.
    if (embedding && legacy) {
      try {
        turboVecHits = await turboVecPrefilter(Array.from(embedding), config, retrievalLimit, request.filters);
        stages.push('turbovec_prefilter');
      } catch (err) {
        console.warn('TurboVec prefilter unavailable (non-blocking):', err instanceof Error ? err.message : err);
        stages.push('turbovec_prefilter_unavailable');
      }
    }

    // STAGE 4: Postgres join
    const postgresMap = pgMap.size > 0 ? pgMap : await postgresJoin(qdrantIds, config);
    stages.push('postgres_join');

    // STAGE 4.5: Parent Atlas enrichment (canonical lineage validation + domain taxonomy)
    let parentAtlasContextMap = new Map<string, ParentAtlasContext>();
    try {
      const sourceRefs = Array.from(
        new Set([
          ...qdrantHits.map(h => h.payload?.source_ref || h.id).filter(Boolean),
          // turboVecHits never carries a payload (TurboVec's /search response is
          // {ids, scores} only, see turboVecPrefilter above) — this branch always
          // evaluated to undefined and contributed nothing; removed rather than
          // widening the type to falsely claim a field that never exists.
          ...rgLexicalHits.map(h => h.file).filter(Boolean)
        ])
      );

      if (sourceRefs.length > 0) {
        parentAtlasContextMap = await batchResolveParentAtlasContext(sourceRefs.slice(0, 100));
        stages.push('parent_atlas_enrichment');
      }
    } catch (err) {
      console.warn('Parent Atlas enrichment failed (non-blocking):', err);
      // Enrichment is non-blocking; ranking proceeds without it
    }

    // STAGE 5: Ranking (now with Parent Atlas context)
    const ranked = rankCandidates(
      qdrantHits,
      turboVecHits,
      rgLexicalHits,
      postgresMap,
      latent256Config?.enabled ? latent256Config.candidatePoolK : 10,
    );

    // Optional candidate-side diversity pass. This is deliberately after canonical ranking,
    // never an independent retrieval lane or RRF vote. Missing packet identity is fail-open:
    // those candidates remain in the result and are not sent to the latent provider.
    let rankedAfterLatent256 = ranked;
    if (config.latent256Dedup?.enabled) {
      rankedAfterLatent256 = await applyConfiguredLatent256Dedup(ranked, config.latent256Dedup);
      stages.push('latent256_candidate_dedup');
    }

    // Enhance ranked candidates with Parent Atlas context
    const enhancedRanked = rankedAfterLatent256.map(candidate => ({
      ...candidate,
      parentAtlasContext: parentAtlasContextMap.get(candidate.path) ?? null
    }));

    stages.push('ranking');

    return {
      candidates: enhancedRanked,
      queryEmbeddingEvidence,
      eg2QueryEvidence,
      read_only_receipt: buildRetrievalReadReceipt(stages, executionMode),
      lanes: { semantic: semanticLane, lexical: lexicalLane },
      evidence_status: enhancedRanked.length === 0 ? 'NO_EVIDENCE' : 'OK',
      timing: {
        embedding: 0, // Placeholder
        qdrant_search: 0,
        turbovec_transform: 0,
        postgres_join: 0,
        total: Date.now() - totalStart
      },
      stages_completed: stages,
      fallback_used: fallbackUsed
    };
  } catch (err) {
    console.error('Unified retrieval failed:', err);
    throw err;
  }
}

/**
 * MAIN ORCHESTRATOR: Execute complete retrieval + summarization pipeline
 */
export async function executeUnifiedRetrievalWithSummarization(
  request: RetrievalRequest,
  config: RetrievalConfig = DEFAULT_CONFIG,
  summarizeOptions?: { max_tokens?: number; temperature?: number }
): Promise<RetrievalResult & { summary?: SummarizationResult }> {
  const retrievalResult = await executeUnifiedRetrieval(request, config);

  if (retrievalResult.candidates.length === 0) {
    return retrievalResult;
  }

  const summaryResult = await summarizeWithLlamaServer(
    retrievalResult.candidates,
    request.query,
    config,
    summarizeOptions
  );

  return {
    ...retrievalResult,
    summary: summaryResult
  };
}

export default {
  generateEmbedding,
  rustNapiSearch,
  qdrantSearch,
  rgPoolLexicalSearch,
  turboVecPrefilter,
  postgresJoin,
  rankCandidates,
  summarizeWithLlamaServer,
  resolveParentAtlasContext,
  enrichFilterWithDomainTaxonomy,
  batchResolveParentAtlasContext,
  executeUnifiedRetrieval,
  executeUnifiedRetrievalWithSummarization
};
