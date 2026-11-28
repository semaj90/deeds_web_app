/**
 * Qdrant collection contracts — canonical schema for Atlas retrieval projections.
 *
 * Rules:
 *  - Postgres JSONB owns the complete canonical semantic record.
 *  - Qdrant payload is a compact, validated projection for retrieval routing.
 *  - Named dense vectors, sparse vectors, and multivectors are separate lanes.
 *  - The 768-dim primary codebase chunk lane is canonical.
 *  - The 384-dim derived retrieval lane is legacy/reference-only and must be
 *    addressed explicitly, never inferred by default.
 *  - Only index fields that participate in filter or routing queries.
 *  - Do NOT index: summary, purpose, full source text, large ontology objects,
 *    complete AST JSON, large feature arrays — those live in Postgres.
 *  - setPayload() for incremental enrichment; overwritePayload() for full
 *    canonical reconciliation (so stale fields cannot survive).
 */

// ── Collection contracts ──────────────────────────────────────────────────────

const SHARED_INDEXED_PAYLOAD_FIELDS = {
  packet_key: 'keyword',
  source_ref: 'keyword',
  workspace_id: 'keyword',
  ontology_version: 'keyword',
  content_hash: 'keyword',
  language: 'keyword',
  domain_class: 'keyword',
  artifact_tier: 'keyword',
  concepts: 'keyword',
  som_cluster: 'integer',
  kmeans_cluster: 'integer',
  metadata_version: 'integer',
} as const;

const SHARED_NON_INDEXED_PAYLOAD_FIELDS = [
  'postgres_id',
  'content_hash',
  'contract_version',
  'metadata_schema',
  'file_path',
  'kmeans_model_version',
  'kmeans_vector_contract',
  'cluster_margin',
  'representation_id',
  'representation_revision',
  'embedding_digest',
  'embedding_model',
  'embedding_dimension',
  'qdrant_vector_dim',
  'embedding_lane',
  'embedding_role',
  'embedding_status',
  'embedding_native_dimension',
  'projection_source_dimension',
  'projection_method',
  'projection_version',
  'normalization',
  'indexed_at',
] as const;

/**
 * Fields approved for a future revision-qualified projection migration.
 *
 * These are deliberately not included in indexedPayloadFields: the EMB3A
 * read-only proof found that the live projection does not yet populate the
 * revision lineage consistently. Keeping this list separate prevents a dry
 * contract helper from being mistaken for authorization to create indexes.
 */
export const REVISION_FILTER_PAYLOAD_FIELDS = {
  canonical_id: 'keyword',
  tree_node_id: 'keyword',
  symbol_version_id: 'keyword',
  workspace_revision: 'keyword',
  source_revision: 'keyword',
  representation_id: 'keyword',
  representation_revision: 'integer',
  graph_revision: 'keyword',
  ontology_revision: 'keyword',
  source_root_authority: 'keyword',
} as const;

export const COLLECTION_CONTRACTS = {
  codebase_chunks_384_hybrid: {
    contractVersion: 'atlas-qdrant-384-hybrid-v1' as const,
    vectors: {
      // Named dense vector in live collection is "content" (not "content_384") — verified 2026-07-22
      content: {
        size: 384,
        distance: 'Cosine' as const,
      },
      summary: {
        size: 384,
        distance: 'Cosine' as const,
      },
    },
    sparseVectors: {
      bm42: {},
    },
    requiredPayloadFields: [
      'packet_key',
      'source_ref',
      'workspace_id',
      'ontology_version',
      'postgres_id',
      'content_hash',
      'contract_version',
      'metadata_schema',
      'metadata_version',
      'file_path',
      'language',
      'embedding_model',
      'embedding_dimension',
    ] as const,
    indexedPayloadFields: SHARED_INDEXED_PAYLOAD_FIELDS,
    nonIndexedPayloadFields: SHARED_NON_INDEXED_PAYLOAD_FIELDS,
  },
  codebase_chunks_768: {
    contractVersion: 'atlas-qdrant-768-source-v1' as const,
    vectors: {
      // Named dense vectors in live collection are "content", "error", "signature" — verified 2026-07-22
      content: {
        size: 768,
        distance: 'Cosine' as const,
      },
      signature: {
        size: 768,
        distance: 'Cosine' as const,
      },
      error: {
        size: 768,
        distance: 'Cosine' as const,
      },
    },
    sparseVectors: {
      bm42: {},
    },
    requiredPayloadFields: [
      'packet_key',
      'source_ref',
      'workspace_id',
      'ontology_version',
      'postgres_id',
      'content_hash',
      'contract_version',
      'metadata_schema',
      'metadata_version',
      'file_path',
      'language',
      'embedding_model',
      'embedding_dimension',
    ] as const,
    indexedPayloadFields: SHARED_INDEXED_PAYLOAD_FIELDS,
    nonIndexedPayloadFields: SHARED_NON_INDEXED_PAYLOAD_FIELDS,
  },
  // EMB3A target contract. This is intentionally separate from the older
  // source contract above: the live v2 collection is dense-only and uses the
  // physical vector name `content`; sparse lanes require their own proof.
  codebase_chunks_768_v2: {
    contractVersion: 'atlas-qdrant-768-semantic-v2' as const,
    vectors: {
      content: {
        size: 768,
        distance: 'Cosine' as const,
      },
    },
    sparseVectors: {},
    requiredPayloadFields: [
      'packet_key',
      'source_ref',
      'workspace_id',
      'ontology_version',
      'postgres_id',
      'content_hash',
      'contract_version',
      'metadata_schema',
      'metadata_version',
      'file_path',
      'language',
      'embedding_model',
      'embedding_dimension',
    ] as const,
    indexedPayloadFields: SHARED_INDEXED_PAYLOAD_FIELDS,
    nonIndexedPayloadFields: SHARED_NON_INDEXED_PAYLOAD_FIELDS,
    revisionFilterPayloadFields: REVISION_FILTER_PAYLOAD_FIELDS,
  },
  atlas_codebase_eg2_mrl_v1: {
    contractVersion: 'atlas-qdrant-eg2-mrl-v1' as const,
    vectors: {
      eg2_256: {
        size: 256,
        distance: 'Cosine' as const,
      },
      eg2_768: {
        size: 768,
        distance: 'Cosine' as const,
      },
    },
    sparseVectors: {
      bm25_code: {},
    },
    requiredPayloadFields: [
      'packet_key',
      'source_ref',
      'workspace_id',
      'ontology_version',
      'postgres_id',
      'content_hash',
      'contract_version',
      'metadata_schema',
      'metadata_version',
      'file_path',
      'language',
      'embedding_model',
      'embedding_dimension',
    ] as const,
    indexedPayloadFields: SHARED_INDEXED_PAYLOAD_FIELDS,
    nonIndexedPayloadFields: SHARED_NON_INDEXED_PAYLOAD_FIELDS,
    revisionFilterPayloadFields: REVISION_FILTER_PAYLOAD_FIELDS,
  },
  codebase_topology_64: {
    contractVersion: 'atlas-qdrant-64-routing-v1' as const,
    vectors: {
      latent_64: {
        size: 64,
        distance: 'Cosine' as const,
      },
    },
    sparseVectors: {},
    requiredPayloadFields: [
      'packet_key',
      'source_ref',
      'workspace_id',
      'ontology_version',
      'postgres_id',
      'content_hash',
      'contract_version',
      'metadata_schema',
      'metadata_version',
      'file_path',
      'language',
      'embedding_model',
      'embedding_dimension',
    ] as const,
  indexedPayloadFields: SHARED_INDEXED_PAYLOAD_FIELDS,
    nonIndexedPayloadFields: SHARED_NON_INDEXED_PAYLOAD_FIELDS,
  },
  // Dense search over taxonomy_nodes (not a codebase-chunk projection — taxonomy
  // nodes have no packet_key/postgres_id, so this intentionally does NOT reuse
  // SHARED_INDEXED_PAYLOAD_FIELDS/SHARED_NON_INDEXED_PAYLOAD_FIELDS, which assume
  // packet identity). Populated by scripts/atlas/embed-chunks.mjs (existing
  // generic NDJSON embed+upsert script, reused as-is) fed by
  // scripts/atlas/export-taxonomy-nodes-ndjson-v1.mjs.
  taxonomy_nodes_768: {
    contractVersion: 'atlas-qdrant-taxonomy-768-v1' as const,
    vectors: {
      content: {
        size: 768,
        distance: 'Cosine' as const,
      },
    },
    sparseVectors: {},
    requiredPayloadFields: [
      'node_key',
      'level',
      'parent_key',
      'display_name',
      'source_ref',
      'embedding_model',
      'embedding_dimension',
    ] as const,
    indexedPayloadFields: {
      node_key: 'keyword',
      parent_key: 'keyword',
      level: 'integer',
      source_ref: 'keyword',
    } as const,
    nonIndexedPayloadFields: ['display_name', 'embedding_model', 'embedding_dimension', 'indexed_at'] as const,
  },
} as const;

export type CollectionName = keyof typeof COLLECTION_CONTRACTS;
export type CollectionContract<N extends CollectionName = 'codebase_chunks_768'> =
  typeof COLLECTION_CONTRACTS[N];

// ── Payload type ──────────────────────────────────────────────────────────────

/**
 * The validated Qdrant payload projection for codebase_chunks_768.
 *
 * This is a SUBSET of AtlasKnowledgeEnvelope — compact retrieval data only.
 * Postgres JSONB holds the full canonical record.
 */
export interface QdrantChunkPayload {
  // Identity — required, indexed
  packet_key:  string;
  source_ref:  string;
  workspace_id: string;
  ontology_version: string;
  postgres_id: string;    // codebase_chunk_index.id (UUID as text)
  content_hash: string;

  // Canonical identity and revision lineage. These remain optional in the
  // projection type until EMB3A proves that the live writer populates them.
  canonical_id?: string;
  tree_node_id?: string;
  symbol_version_id?: string;
  workspace_revision?: string;
  source_revision?: string;
  graph_revision?: string;
  ontology_revision?: string;
  source_root_authority?: 'ACTIVE_RUNTIME' | 'QUARANTINED' | 'ARCHIVE' | 'GENERATED' | 'VENDOR';

  // Contract version — required, not indexed
  contract_version: string;
  metadata_schema:   'atlas-semantic-metadata-v1';
  metadata_version:  number;

  // Source metadata — required
  file_path:  string;
  language:   string;

  // Routing signals — optional, indexed
  domain_class?:  string;
  artifact_tier?: 'hot' | 'warm' | 'cold';
  concepts?:      string[];
  som_cluster?:   number;
  kmeans_cluster?: number;
  community_id?: number;
  node_kind?: string;
  taxonomy_tags?: string[];
  topology_4d?: number[];
  page_rank?: number;

  // Cluster provenance — not indexed
  kmeans_model_version?:   string;
  kmeans_vector_contract?: string;  // e.g. "legacy-content-768-v1"
  cluster_margin?:         number;

  // Embedding provenance — not indexed
  embedding_model:     string;
  representation_id?: 'semantic_768' | 'legacy_384' | 'semantic_512' | 'semantic_256' | 'semantic_128' | 'semantic_mrl_512' | 'semantic_mrl_256' | 'semantic_mrl_128' | 'eg2_mrl_768' | 'eg2_mrl_512' | 'eg2_mrl_256' | 'eg2_mrl_128' | 'latent_256' | 'latent_128' | 'latent_64';
  representation_revision?: number;
  embedding_digest?: string;
  embedding_dimension: 64 | 128 | 256 | 384 | 512 | 768;
  qdrant_vector_dim?: 64 | 128 | 256 | 384 | 512 | 768;
  embedding_lane?: 'dense_384' | 'dense_768' | 'eg2_mrl_256' | 'eg2_mrl_512' | 'eg2_mrl_128' | 'latent_256' | 'latent_128' | 'latent_64';
  embedding_role?: 'canonical_online_retrieval' | 'canonical_native_semantic' | 'routing_only' | 'derived';
  embedding_status?: 'ACTIVE' | 'REFERENCE_ONLY' | 'MIGRATION_SOURCE' | 'SUPERSEDED';
  embedding_native_dimension?: 384 | 768;
  projection_source_dimension?: 384 | 768;
  projection_method?: 'none' | 'direct_slice' | 'autoencoder' | 'latent' | 'projection';
  projection_version?: string;
  normalization?: 'L2' | 'none';
  indexed_at:          string; // ISO timestamp
}

// ── Projection hash ───────────────────────────────────────────────────────────

import { createHash } from 'crypto';

/**
 * Deterministic SHA-256 of the canonical payload.
 * Used to detect whether Qdrant is in sync with Postgres.
 */
export function hashQdrantPayload(payload: QdrantChunkPayload): string {
  return createHash('sha256')
    .update(JSON.stringify(payload, Object.keys(payload).sort()))
    .digest('hex');
}

// ── Reconciliation helper ─────────────────────────────────────────────────────

/**
 * Decide whether a point needs to be re-projected.
 * Returns true if the stored hash differs from the canonical hash.
 */
export function needsProjection(
  canonicalPayload: QdrantChunkPayload,
  storedHash: string | null | undefined
): boolean {
  if (!storedHash) return true;
  return hashQdrantPayload(canonicalPayload) !== storedHash;
}

// ── Payload validator ─────────────────────────────────────────────────────────

export class PayloadValidationError extends Error {
  constructor(
    public readonly field: string,
    message: string
  ) {
    super(`PayloadValidationError [${field}]: ${message}`);
    this.name = 'PayloadValidationError';
  }
}

/**
 * Validates a QdrantChunkPayload against the collection contract.
 * Throws PayloadValidationError on the first missing required field.
 */
export function validateQdrantPayloadForCollection(
  collection: CollectionName,
  payload: Partial<QdrantChunkPayload>
): asserts payload is QdrantChunkPayload {
  const contract = COLLECTION_CONTRACTS[collection];
  for (const field of contract.requiredPayloadFields) {
    const val = (payload as Record<string, unknown>)[field];
    if (val === undefined || val === null || val === '') {
      throw new PayloadValidationError(field, `Required field is missing or empty`);
    }
  }
  // Infer expected dimension from the size of the primary dense vector
  const vecMap = contract.vectors as Record<string, { size: number }>;
  const expectedDimension: 64 | 384 | 768 =
    'eg2_768' in vecMap ? 768 :
    vecMap['content']?.size === 768 ? 768 :
    'latent_64' in vecMap ? 64 :
    384;

  if (payload.embedding_dimension !== expectedDimension) {
    throw new PayloadValidationError(
      'embedding_dimension',
      `Expected ${expectedDimension}, got ${payload.embedding_dimension}`
    );
  }

  if (payload.embedding_dimension === 384) {
    if (payload.embedding_native_dimension !== undefined && payload.embedding_native_dimension !== 768) {
      throw new PayloadValidationError(
        'embedding_native_dimension',
        `384 retrieval projections must declare native dimension 768 when lineage is present`
      );
    }
    if (payload.embedding_lane !== undefined && payload.embedding_lane !== 'dense_384') {
      throw new PayloadValidationError(
        'embedding_lane',
        `384 retrieval projections must use embedding_lane=dense_384`
      );
    }
    if (payload.projection_method !== undefined && payload.projection_method === 'none') {
      throw new PayloadValidationError(
        'projection_method',
        `384 retrieval projections cannot declare projection_method=none`
      );
    }
  }

  if (collection === 'atlas_codebase_eg2_mrl_v1') {
    const allowedEg2Lanes = new Set(['dense_768', 'eg2_mrl_256', 'eg2_mrl_512', 'eg2_mrl_128']);
    if (payload.embedding_lane !== undefined && !allowedEg2Lanes.has(payload.embedding_lane)) {
      throw new PayloadValidationError(
        'embedding_lane',
        `EG2 MRL collection requires an EG2 MRL or dense_768 lane, got ${payload.embedding_lane}`
      );
    }
    const allowedEg2Reps = new Set(['semantic_768', 'eg2_mrl_768', 'eg2_mrl_256', 'eg2_mrl_512', 'eg2_mrl_128']);
    if (payload.representation_id !== undefined && !allowedEg2Reps.has(payload.representation_id)) {
      throw new PayloadValidationError(
        'representation_id',
        `EG2 MRL collection does not allow representation_id=${payload.representation_id}`
      );
    }
    return;
  }

  if (payload.embedding_dimension === 768 && payload.embedding_lane !== undefined && payload.embedding_lane !== 'dense_768') {
    throw new PayloadValidationError(
      'embedding_lane',
      `768 native embeddings must use embedding_lane=dense_768 when lane lineage is declared`
    );
  }

  if (payload.representation_id !== undefined) {
    const expectedRepresentation = payload.embedding_dimension === 768 ? 'semantic_768' : 'legacy_384';
    if (payload.representation_id !== expectedRepresentation) {
      throw new PayloadValidationError(
        'representation_id',
        `Expected ${expectedRepresentation} for embedding_dimension=${payload.embedding_dimension}, got ${payload.representation_id}`
      );
    }
  }
}

export function validateQdrantPayload(
  payload: Partial<QdrantChunkPayload>
): asserts payload is QdrantChunkPayload {
  validateQdrantPayloadForCollection('codebase_chunks_768', payload);
}

// ── Qdrant index creation SQL helper ────────────────────────────────────────────

/**
 * Returns the Qdrant HTTP payload to create a field index.
 * Call POST /collections/{name}/index for each entry.
 */
export function buildFieldIndexRequests(
  collection: CollectionName = 'codebase_chunks_768'
): Array<{ field_name: string; field_schema: string }> {
  const contract = COLLECTION_CONTRACTS[collection];
  return Object.entries(contract.indexedPayloadFields).map(([field, schema]) => ({
    field_name:   field,
    field_schema: schema,
  }));
}

/**
 * Read-only plan for the lineage indexes needed by a future populated
 * projection. Callers must not send this result to Qdrant until the source,
 * snapshot, outbox, and payload propagation gates are proven.
 */
export function buildRevisionFilterIndexPlan(): Array<{
  field_name: string;
  field_schema: string;
  status: 'BLOCKED_UNTIL_LINEAGE_POPULATED';
}> {
  return Object.entries(REVISION_FILTER_PAYLOAD_FIELDS).map(([field, schema]) => ({
    field_name: field,
    field_schema: schema,
    status: 'BLOCKED_UNTIL_LINEAGE_POPULATED' as const,
  }));
}
