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
import type { SearchFilter, SearchLane } from './types.js';
import type { SearchTier } from './search-contract.js';
import { inferRetrievalTier } from './search-contract.js';
import { embedQueryForLane, type QueryVectorBundle } from './embedding-service.js';
import type { Semantic768QueryExecutionEvidence } from '../embedding/canonical-embed.js';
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
  qdrantPointId: QdrantPointId;
  packetKey?: string;
  sourceRef?: string;
  sourceRevision?: string;
  workspaceRevision?: string;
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
): Promise<Array<{ id: string; score: number; rank: number }>> {
  const startTime = Date.now();
  try {
    const res = await fetch(
      `http://${config.turbovec.host}:${config.turbovec.port}/search`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vector: embedding.slice(0, 64), // Use first 64-dim as proxy
          limit: filters?.per_lane_limit ?? limit,
          cluster_filter: filters?.kmeans_cluster_ids,
          threshold: 0.3
        })
      }
    );

    if (!res.ok) throw new Error(`TurboVec search failed: ${res.status}`);
    const data = await res.json() as { ids: string[]; scores: number[] };
    return (data.ids || []).map((id, idx) => ({
      id,
      score: data.scores?.[idx] || 0,
      rank: idx + 1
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

/** The trusted workspace revision from the single resolver owner; null (never a guess) when no operator pin is set. */
async function readAdmittedWorkspaceRevision(): Promise<string | null> {
  return (await resolveTrustedWorkspaceAuthorityV1()).workspaceRevision;
}

/** Bridge and binding must agree on source_revision; a disagreement attaches no revision rather than choosing one. */
function revisionConflict(r: any): boolean {
  return Boolean(r.lineage_source_revision && r.binding_source_revision && r.lineage_source_revision !== r.binding_source_revision);
}

async function postgresPgvectorSearch(
  queryVector: Float32Array,
  _config: RetrievalConfig,
  filters: SearchFilter | undefined,
  limit: number,
): Promise<Array<{ id: string; score: number; payload: any }>> {
  if (queryVector.length !== 768 || Array.from(queryVector).some((x) => !Number.isFinite(x))) throw new Error('QUERY_VECTOR_INVALID');
  const unsupported = Object.entries(filters ?? {}).filter(([k, v]) => v != null && !(Array.isArray(v) && v.length === 0) && !['source_ref_pattern', 'per_lane_limit', 'keywords', 'keyword_variants'].includes(k));
  if (unsupported.length) throw new Error(`PGVECTOR_FILTER_UNSUPPORTED:${unsupported.map(([k]) => k).join(',')}`);
  const refPrefix = filters?.source_ref_pattern ? `${String(filters.source_ref_pattern).replace(/[%_\\]/g, '\\$&')}%` : null;
  const vec = `[${Array.from(queryVector).join(',')}]`;
  const n = Math.min(Math.max(limit, 1), 50);
  // Lazy import: the shared pool owner is only loaded when this executor runs, so the orchestrator stays importable without app DB env.
  const { pool } = await import('$lib/server/db/client.js');
  const admittedWorkspace = await readAdmittedWorkspaceRevision();
  const client = await pool.connect();
  let merged: any[] = [];
  try {
    await client.query('BEGIN READ ONLY');
    await client.query('SET LOCAL hnsw.ef_search = 40');
    const res = await client.query(
      `WITH top AS (
         SELECT id, relative_path, symbol, kind, source_ref, file_content_hash, source_revision, workspace_revision, representation_revision, 1 - (content_embedding_768 <=> $1::vector(768)) AS cosine
           FROM codebase_chunk_index
          WHERE content_embedding_768 IS NOT NULL AND ($3::text IS NULL OR source_ref LIKE $3 ESCAPE '\\')
          ORDER BY content_embedding_768 <=> $1::vector(768), id LIMIT $2)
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
    payload: { packet_key: r.lineage_packet_key ?? packetByRef.get(r.source_ref) ?? undefined, source_ref: r.source_ref ?? undefined, source_revision: revisionConflict(r) ? undefined : (r.source_revision ?? r.lineage_source_revision ?? r.binding_source_revision ?? undefined),
      evidence_refs: Array.isArray(r.lineage_evidence_refs) ? r.lineage_evidence_refs.map(String) : undefined,
      workspace_revision: revisionConflict(r) ? undefined : (r.workspace_revision ?? r.binding_workspace_revision ?? undefined), revision_binding: revisionConflict(r) ? 'REVISION_CONFLICT' : r.binding_workspace_revision ? 'EXACT_BINDING' : 'NONE', representation_revision: r.representation_revision ?? undefined, relative_path: r.relative_path, symbol: r.symbol, kind: r.kind,
      backend: 'postgres_pgvector', embedding_column: 'content_embedding_768', packet_binding: r.lineage_packet_key ? 'LINEAGE_PROVEN' : packetByRef.get(r.source_ref) ? 'SOURCE_REF_UNIQUE' : 'NONE', pgvector_rank: idx + 1 },
  }));
}

/**
 * STAGE 4: Postgres truth join
 * Merge Qdrant results with canonical Postgres metadata
 */
async function postgresJoin(
  qdrantIds: string[],
  config: RetrievalConfig
): Promise<Map<string, { candidateId: string; relative_path: string; symbol: string; kind: string }>> {
  if (qdrantIds.length === 0) return new Map();
  if (!config.postgres.password) {
    // No credential in source: an unconfigured join is an explicit failure, never a guess.
    throw new Error('POSTGRES_ENRICHMENT_UNAVAILABLE:POSTGRES_PASSWORD');
  }
  const pool = new Pool(config.postgres);
  try {

    const res = await pool.query(
      `SELECT id, qdrant_id, relative_path, symbol, kind
         FROM codebase_chunk_index
        WHERE qdrant_id = ANY($1::text[])
        LIMIT 20`,
      [qdrantIds.map((id) => String(id))]
    );

    const map = new Map<string, any>();
    (res.rows || []).forEach((row) => {
      map.set(String(row.qdrant_id), {
        candidateId: String(row.id),
        relative_path: row.relative_path,
        symbol: row.symbol,
        kind: row.kind
      });
    });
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
  turboVecHits: Array<{ id: string; score: number; rank: number }>,
  rgLexicalHits: Array<{ id: string; file: string; line: number; score: number; rank: number }>,
): Map<string, Array<{ id: string; rrfContribution: number; rank: number; metadata?: Record<string, unknown>; text?: string }>> {
  const laneMap = new Map<string, Array<{ id: string; rrfContribution: number; rank: number; metadata?: Record<string, unknown>; text?: string }>>();

  // RF6: qdrant_dense and turbovec are two executors of one logical `semantic` lane.
  // Keep the stronger single contribution per candidate ID and retain both physical
  // executors in `metadata.executors` as provenance (never double-vote).
  const semanticById = new Map<
    string,
    {
      id: string;
      rrfContribution: number;
      rank: number;
      metadata: Record<string, unknown>;
      text?: string;
      executors: string[];
    }
  >();

  qdrantHits.forEach((hit, idx) => {
    const rank = idx + 1;
    const contrib = laneContribution(rank, RRF_LANE_WEIGHTS.dense_vector);
    const existing = semanticById.get(hit.id);
    if (!existing) {
      semanticById.set(hit.id, {
        id: hit.id,
        rank,
        rrfContribution: contrib,
        metadata: {
          source: 'qdrant_dense',
          score: hit.score,
          payload: hit.payload,
          executors: ['qdrant_dense'],
        },
        text: hit.payload?.relative_path ?? hit.payload?.source_ref ?? hit.id,
        executors: ['qdrant_dense'],
      });
    } else if (contrib > existing.rrfContribution) {
      existing.rank = rank;
      existing.rrfContribution = contrib;
      existing.metadata = {
        ...existing.metadata,
        source: 'qdrant_dense',
        score: hit.score,
        payload: hit.payload,
        executors: existing.executors,
      };
      existing.text = hit.payload?.relative_path ?? hit.payload?.source_ref ?? hit.id;
    }
  });

  for (const hit of turboVecHits) {
    const contrib = laneContribution(hit.rank, RRF_LANE_WEIGHTS.turbovec);
    const existing = semanticById.get(hit.id);
    if (!existing) {
      semanticById.set(hit.id, {
        id: hit.id,
        rank: hit.rank,
        rrfContribution: contrib,
        metadata: {
          source: 'turbovec',
          score: hit.score,
          executors: ['turbovec'],
        },
        executors: ['turbovec'],
      });
    } else {
      if (!existing.executors.includes('turbovec')) {
        existing.executors.push('turbovec');
      }
      if (contrib > existing.rrfContribution) {
        existing.rank = hit.rank;
        existing.rrfContribution = contrib;
        existing.metadata = {
          ...existing.metadata,
          source: 'turbovec',
          score: hit.score,
        };
      }
      existing.metadata.executors = [...existing.executors];
    }
  }

  laneMap.set(
    'semantic',
    [...semanticById.values()].map(({ executors: _executors, ...entry }) => entry)
  );

  laneMap.set(
    'lexical',
    rgLexicalHits.map((hit) => ({
      id: hit.id,
      rank: hit.rank,
      rrfContribution: laneContribution(hit.rank, RRF_LANE_WEIGHTS.lexical),
      metadata: { source: 'rg_pool', score: hit.score, file: hit.file, line: hit.line },
      text: `${hit.file}:${hit.line}`
    }))
  );

  return laneMap;
}

export function rankCandidates(
  qdrantHits: Array<{ id: string; score: number; payload: any }>,
  turboVecHits: Array<{ id: string; score: number; rank: number }>,
  rgLexicalHits: Array<{ id: string; file: string; line: number; score: number; rank: number }>,
  postgresMap: Map<string, any>,
  resultLimit = 10,
): RankedCandidate[] {
  const combined = combineRRFLanes(buildRrfLaneMap(qdrantHits, turboVecHits, rgLexicalHits));
  const qdrantById = new Map(qdrantHits.map((hit) => [hit.id, hit]));
  const qdrantRankById = new Map(qdrantHits.map((hit, index) => [hit.id, index + 1]));
  const turboVecRankById = new Map(turboVecHits.map((hit) => [hit.id, hit.rank]));

  return combined
    .map((result) => {
      const pgData = postgresMap.get(result.id) || {
        candidateId: null,
        relative_path: 'N/A',
        symbol: 'N/A',
        kind: 'N/A'
      };
      const qdrant = qdrantById.get(result.id);
      const payload = qdrant?.payload ?? {};
      const packetKey = typeof payload.packet_key === 'string' && payload.packet_key.length > 0
        ? payload.packet_key
        : typeof payload.packetKey === 'string' && payload.packetKey.length > 0
          ? payload.packetKey
          : undefined;
      const sourceRef = typeof payload.source_ref === 'string' && payload.source_ref.length > 0
        ? payload.source_ref
        : typeof payload.sourceRef === 'string' && payload.sourceRef.length > 0
          ? payload.sourceRef
          : undefined;
      const sourceRevision = typeof payload.source_revision === 'string' && payload.source_revision.length > 0
        ? payload.source_revision
        : typeof payload.sourceRevision === 'string' && payload.sourceRevision.length > 0
          ? payload.sourceRevision
          : undefined;
      const workspaceRevision = typeof payload.workspace_revision === 'string' && payload.workspace_revision.length > 0
        ? payload.workspace_revision
        : typeof payload.workspaceRevision === 'string' && payload.workspaceRevision.length > 0
          ? payload.workspaceRevision
          : undefined;
      const symbolVersionId = typeof payload.symbol_version_id === 'string' && payload.symbol_version_id.length > 0
        ? payload.symbol_version_id
        : typeof payload.symbolVersionId === 'string' && payload.symbolVersionId.length > 0
          ? payload.symbolVersionId
          : null;
      const missingFields = (['packetKey', 'sourceRef', 'sourceRevision', 'workspaceRevision'] as const)
        .filter(field => ({ packetKey, sourceRef, sourceRevision, workspaceRevision }[field] == null));
      const fromPostgres = payload.backend === 'postgres_pgvector';
      const qdrantPointId = fromPostgres ? null : (qdrant?.id ?? null);
      const candidateId = typeof pgData.candidateId === 'string' && pgData.candidateId.length > 0
        ? pgData.candidateId
        : null;
      const identity: CandidateIdentityV1 = {
        candidateId,
        qdrantPointId,
        packetKey: packetKey ?? null,
        sourceRef: sourceRef ?? null,
        sourceRevision: sourceRevision ?? null,
        workspaceRevision: workspaceRevision ?? null,
        symbolVersionId,
        evidenceRefs: Array.isArray(payload.evidence_refs) ? payload.evidence_refs : null,
        packetBinding: fromPostgres ? (payload.packet_binding ?? 'NONE') : undefined,
        revisionBinding: fromPostgres ? (payload.revision_binding ?? 'NONE') : undefined,
        identitySource: fromPostgres ? 'POSTGRES_CANONICAL_V1' : qdrant ? 'QDRANT_PAYLOAD_V1' : 'NOT_AVAILABLE',
        missingFields,
      };
      const breakdown = new Map(result.rrfBreakdown.map((item) => [item.lane, item.contribution]));

      return {
        id: result.id,
        identity,
        ...(candidateId ? { candidateId } : {}),
        qdrantPointId: qdrantPointId ?? result.id,
        packetKey,
        sourceRef,
        sourceRevision,
        workspaceRevision,
        score: result.finalScore,
        path: pgData.relative_path,
        symbol: pgData.symbol,
        kind: pgData.kind,
        rg_matches: breakdown.has('lexical') ? 1 : 0,
        ranks: {
          qdrant_dense: qdrantRankById.get(result.id),
          turbovec: turboVecRankById.get(result.id),
          rg_lexical: breakdown.get('lexical')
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
      extracted_entities: [], // TODO: wire LangExtract
      key_relations: [], // TODO: wire LangExtract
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
    try {
      const dense768 = await embedQueryForLane(request.query, 'dense_768');
      if (!dense768?.vector) throw new Error('Failed to generate query vector bundle');
      queryVectors = { dense384: null, dense768, latent64: null };
      embedding = dense768.vector;
      queryEmbeddingEvidence = dense768.semantic768ExecutionEvidence ?? null;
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
    const semanticExecutor = process.env.UNIFIED_SEMANTIC_EXECUTOR === 'qdrant' ? 'qdrant' : 'postgres_pgvector';
    const pgMap = new Map<string, { candidateId: string; relative_path: string; symbol: string; kind: string }>();
    if (queryVectors && embedding && semanticExecutor === 'postgres_pgvector') {
      try {
        qdrantHits = await postgresPgvectorSearch(embedding, config, request.filters, retrievalLimit);
        for (const h of qdrantHits) pgMap.set(h.id, { candidateId: h.id, relative_path: h.payload.relative_path, symbol: h.payload.symbol, kind: h.payload.kind });
        semanticLane = { status: 'OK', executor: 'postgres_pgvector', note: PGVECTOR_EXECUTOR_CAVEAT };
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
    if (embedding) {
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
