/**
 * Stage 3: Candidate Hydration into Feature Envelopes
 *
 * Converts fused candidates into complete FeatureEnvelope objects.
 * Happens exactly once per candidate (not repeated).
 *
 * Joins codebase_chunk_index (real chunks with embeddings) with atlas_packets (canonical identity)
 * to construct complete packet structures for downstream reranking and synthesis.
 */

import { db } from '$lib/server/db/client.js';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { FeatureEnvelopeSchema, type FeatureEnvelope } from './feature-envelope.js';
import type { FusedCandidate } from './fuse-candidates.js';
import { generateTitleIdentity } from '../ace/title-id-generator.js';

function asFiniteNumber(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

interface RowLike {
  id: string;
  page_rank_score: number | null;
  source_revision?: string | null;
  workspace_revision?: string | null;
  metadata: Record<string, unknown> | null;
  output_meta: Record<string, unknown> | null;
}

function pickString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed) return trimmed;
    }
  }
  return null;
}

function pickNumber(...values: unknown[]): number | null {
  for (const value of values) {
    const parsed = typeof value === 'number' ? value : Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function extractRowIdentity(row: RowLike): {
  workspaceId: string | null;
  workspaceRevision: string | null;
  sourceRevision: string | null;
  representationId: string | null;
  representationRevision: number | null;
  symbolVersionId: string | null;
  stableSymbolId: string | null;
  treeNodeId: string | null;
  pageRankScore: number | null;
} {
  const metadata = row.metadata ?? {};
  const outputMeta = row.output_meta ?? {};
  return {
    workspaceId: pickString(metadata.workspace_id, metadata.workspaceId, outputMeta.workspace_id, outputMeta.workspaceId),
    workspaceRevision: pickString(row.workspace_revision,
      metadata.workspace_revision,
      metadata.workspaceRevision,
      outputMeta.workspace_revision,
      outputMeta.workspaceRevision,
    ),
    sourceRevision: pickString(row.source_revision,
      metadata.source_revision,
      metadata.sourceRevision,
      metadata.source_revision_id,
      metadata.sourceRevisionId,
      outputMeta.source_revision,
      outputMeta.sourceRevision,
      outputMeta.source_revision_id,
      outputMeta.sourceRevisionId,
    ),
    representationId: pickString(
      metadata.representation_id,
      metadata.representationId,
      outputMeta.representation_id,
      outputMeta.representationId,
    ),
    representationRevision: pickNumber(
      metadata.representation_revision,
      metadata.representationRevision,
      outputMeta.representation_revision,
      outputMeta.representationRevision,
    ),
    symbolVersionId: pickString(
      metadata.symbol_version_id,
      metadata.symbolVersionId,
      outputMeta.symbol_version_id,
      outputMeta.symbolVersionId,
    ),
    stableSymbolId: pickString(
      metadata.stable_symbol_id,
      metadata.stableSymbolId,
      outputMeta.stable_symbol_id,
      outputMeta.stableSymbolId,
    ),
    treeNodeId: pickString(
      metadata.tree_node_id,
      metadata.treeNodeId,
      outputMeta.tree_node_id,
      outputMeta.treeNodeId,
    ),
    pageRankScore: pickNumber(
      row.page_rank_score,
      metadata.page_rank_score,
      metadata.pageRankScore,
      outputMeta.page_rank_score,
      outputMeta.pageRankScore,
    ),
  };
}

export interface HydrationProofContext {
  workspaceId?: string | null;
  workspaceRevision?: string | null;
  sourceRevision?: string | null;
  representationId?: string | null;
  representationRevision?: number | null;
  repositorySourceBindings?: readonly { repositoryId: string; sourceRef: string }[];
}

export interface HydrationProofSummary {
  canonicalJoinedCount: number;
  canonicalJoinMissingCount: number;
  workspaceRejectedCount: number;
  workspaceRevisionRejectedCount: number;
  sourceRevisionRejectedCount: number;
  representationRejectedCount: number;
  representationRevisionRejectedCount: number;
  graphScoreAttachedCount: number;
  graphScoreMissingCount: number;
  summaryResolvedCount: number;
  summaryStaleRejectedCount: number;
  validationReasons: Record<string, number>;
  candidateResolutions: Array<{
    packetKey: string;
    symbolVersionId: string | null;
    sourceRef: string;
    status: 'HYDRATED' | 'AMBIGUOUS_IDENTITY' | 'AMBIGUOUS_SOURCE_REF' | 'CANONICAL_JOIN_MISSING' | 'REVISION_REJECTED' | 'ENVELOPE_REJECTED';
    matchedBy?: 'EXACT_IDENTITY' | 'UNIQUE_SOURCE_REF';
    rowId?: string;
    reason?: string;
  }>;
}

export interface HydratedCandidatesWithProof {
  envelopes: FeatureEnvelope[];
  proof: HydrationProofSummary;
}

function buildLexicalSignal(candidate: FusedCandidate) {
  // BM25 scores are unbounded. Use the existing monotone bounded transform
  // while retaining the executor in retrieval_source/retrieval_sources.
  if (candidate.scoreSource === 'postgres_bm25') {
    if (!Number.isFinite(candidate.score) || candidate.score < 0) return undefined;
    const score = candidate.score / (1 + candidate.score);
    return { name: 'lexical' as const, score, matched_terms: [], query_coverage: score, confidence: score };
  }
  // Trigram is a spelling fallback and is not a lexical relevance signal.
  // Re-clamp defensively to the schema's [0,1].
  if (candidate.scoreSource !== 'postgres_fts') {
    return undefined;
  }

  const score = Math.max(0, Math.min(1, asFiniteNumber(candidate.score)));

  return {
    name: 'lexical' as const,
    score,
    matched_terms: [],
    query_coverage: score,
    confidence: score,
  };
}

function buildDenseSignal(candidate: FusedCandidate, qdrantPointId: string | null) {
  if (candidate.embeddingLane !== 'dense_768') {
    return undefined;
  }

  const score = asFiniteNumber(candidate.score);

  return {
    name: 'dense' as const,
    score,
    qdrant_point_id: qdrantPointId ?? candidate.packetKey,
    embedding_lane: candidate.embeddingLane,
    embedding_status: 'ACTIVE' as const,
    embedding_native_dimension: 768,
    projection_source_dimension: undefined,
    projection_method: 'none' as const,
    projection_version: 'embeddinggemma-768-native-v1',
    metric: 'cosine' as const,
    confidence: score,
  };
}

/**
 * Hydrate fused candidates into complete feature envelopes
 * Fetches all required fields from Postgres in bulk
 * Joins codebase_chunk_index with atlas_packets for complete packet identity
 */
export async function hydrateCandidates(
  candidates: FusedCandidate[],
): Promise<FeatureEnvelope[]> {
  const result = await hydrateCandidatesWithProof(candidates);
  return result.envelopes;
}

export async function hydrateCandidatesWithProof(
  candidates: FusedCandidate[],
  expected?: HydrationProofContext,
): Promise<HydratedCandidatesWithProof> {
  if (candidates.length === 0) {
    return {
      envelopes: [],
      proof: {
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
    };
  }

  try {
    // Extract unique lookups from candidates
    const sourceRefs = [...new Set(candidates.filter(c => !c.lineageBindingChecksum).map(c => c.sourceRef).filter(Boolean))];
    const legacyCandidates = candidates.filter(candidate => !candidate.lineageBindingChecksum);
    const packetKeys = [...new Set(legacyCandidates.map(c => c.packetKey).filter(Boolean))];
    const candidateIds = [...new Set([
      ...candidates.map((candidate) => candidate.physicalChunkRowId).filter((value): value is string => Boolean(value)),
      ...packetKeys,
      ...legacyCandidates.map((candidate) => candidate.packetId).filter((value): value is string => Boolean(value)),
      ...legacyCandidates.map(c => c.symbolVersionId).filter((v): v is string => Boolean(v)),
    ])];

    const CHUNK_COLUMNS = sql`
        chunk.id,
        chunk.qdrant_id,
        chunk.relative_path,
        chunk.source_ref,
        chunk.source_revision,
        chunk.workspace_revision,
        chunk.symbol,
        chunk.summary,
        chunk.content,
        chunk.semantic_tags,
        chunk.metadata,
        chunk.domain,
        chunk.som_cluster,
        chunk.page_rank_score,
        chunk.community_id,
        chunk.content_hash,
        chunk.chunk_id,
        chunk.lineage_binding_checksum,
        chunk.content_hash_scope, chunk.content_hash_algorithm, chunk.content_hash_version,
        chunk.updated_at,
        chunk.language,
        chunk.kind,
        chunk.output_meta
    `;

    // Build a FRESH value list per predicate. Reusing one `SQL` fragment
    // object across multiple positions in a single template relies on
    // implicit re-parameterization behavior — do not depend on that even
    // if the current Drizzle version happens to handle it; a fresh
    // sql.join() per occurrence is unambiguous regardless of driver version.
    const valueList = (values: string[]) => sql.join(values.map((value) => sql`${value}`), sql`, `);

    // Query 1 — exact identity match (id or metadata packet_key). Bounded by
    // the count of distinct requested identities; each id is a primary key,
    // so this cannot be starved by duplicate rows the way a source_ref match can.
    // Physical chunk UUIDs can use the primary key directly. Only search
    // metadata for identities that did not resolve through that index.
    const uuidIds = candidateIds.filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
    const primaryResult = uuidIds.length > 0 ? await db.execute(sql`
          SELECT ${CHUNK_COLUMNS} FROM codebase_chunk_index chunk
          WHERE chunk.id = ANY(${sql`ARRAY[${valueList(uuidIds)}]::uuid[]`})
        `) : { rows: [] as unknown[] };
    const resolvedPrimary = new Set((primaryResult.rows as Array<{ id: string }>).map((row) => row.id));
    const remainingIds = candidateIds.filter((id) => !resolvedPrimary.has(id));
    // Every branch must stay index-backed: one unindexed OR branch scans the whole table
    // (measured 17 s on 285k rows). UUID ids are resolved by the primary-key query above.
    // output_meta packet_key/symbol_version_id are not searched: no index, no writer, 0 rows.
    const exactResult = remainingIds.length > 0
      ? await db.execute(sql`
          WITH hits AS MATERIALIZED (
            SELECT id FROM codebase_chunk_index WHERE (metadata->>'packet_key') IN (${valueList(remainingIds)})
            UNION SELECT id FROM codebase_chunk_index WHERE (metadata->>'tree_node_id') IN (${valueList(remainingIds)})
            UNION SELECT id FROM codebase_chunk_index WHERE (output_meta->>'tree_node_id') IN (${valueList(remainingIds)})
            UNION SELECT id FROM codebase_chunk_index WHERE metadata @> ANY(ARRAY[${sql.join(
              remainingIds.map((value) => sql`jsonb_build_object('symbol_version_id', ${value}::text)`),
              sql`, `,
            )}])
          )
          SELECT ${CHUNK_COLUMNS}
          FROM hits JOIN codebase_chunk_index chunk ON chunk.id = hits.id
          LIMIT ${remainingIds.length + 10}
        `)
      : { rows: [] as unknown[] };

    // Query 2 — source_ref fallback for candidates the exact query didn't
    // resolve. `codebase_chunk_index` can carry hundreds of duplicate rows
    // per source_ref (repeated re-indexing without cleanup — e.g.
    // schema-postgres.ts has 369). A DISTINCT ON "pick the newest" fallback
    // is semantically UNSAFE: it deterministically picks A row, not
    // necessarily the CORRECT row (multiple rows sharing a source_ref may
    // be legitimately distinct chunks, not just re-index duplicates). So
    // instead we count matches per source_ref via a window function and
    // only auto-resolve source_refs with exactly one match; source_refs
    // with more than one match are surfaced as AMBIGUOUS_SOURCE_REF rather
    // than silently guessed.
    const primaryResolvedSources = new Set(sourceRefs.filter((ref) =>
      candidates.filter((candidate) => candidate.sourceRef === ref)
        .every((candidate) => resolvedPrimary.has(candidate.packetKey))));
    const fallbackRefs = sourceRefs.filter((ref) => !primaryResolvedSources.has(ref));
    const fallbackResult = fallbackRefs.length > 0
      ? await db.execute(sql`
          WITH ranked AS (
            SELECT
              id, qdrant_id, relative_path, source_ref, source_revision, workspace_revision, symbol, summary, content,
              semantic_tags, metadata, domain, som_cluster, page_rank_score,
              community_id, content_hash, updated_at, language, kind, output_meta,
              COUNT(*) OVER (PARTITION BY source_ref) AS match_count,
              ROW_NUMBER() OVER (PARTITION BY source_ref ORDER BY updated_at DESC) AS rn
            FROM codebase_chunk_index
            WHERE source_ref IN (${valueList(fallbackRefs)})
          )
          SELECT
            id, qdrant_id, relative_path, source_ref, source_revision, workspace_revision, symbol, summary, content,
            semantic_tags, metadata, domain, som_cluster, page_rank_score,
            community_id, content_hash, updated_at, language, kind, output_meta,
            match_count
          FROM ranked
          WHERE rn = 1
        `)
      : { rows: [] as unknown[] };

    const ambiguousSourceRefs = new Set<string>();
    const unambiguousFallbackRows: unknown[] = [];
    for (const row of fallbackResult.rows) {
      const typed = row as { source_ref: string | null; match_count: string | number };
      if (Number(typed.match_count) > 1) {
        if (typed.source_ref) ambiguousSourceRefs.add(typed.source_ref);
        continue; // do not use an unproven "newest wins" guess for identity resolution
      }
      unambiguousFallbackRows.push(row);
    }

    type ChunkRow = {
      chunk_id?: string | null;
      lineage_binding_checksum?: string | null;
      content_hash_scope?: string | null;
      content_hash_algorithm?: string | null;
      content_hash_version?: number | null;
      source_revision?: string | null;
      workspace_revision?: string | null;
      id: string;
      qdrant_id: string | null;
      relative_path: string;
      source_ref: string | null;
      symbol: string | null;
      summary: string | null;
      content: string | null;
      semantic_tags: string[] | null;
      metadata: Record<string, unknown> | null;
      domain: string | null;
      som_cluster: number | null;
      page_rank_score: number | null;
      community_id: number | null;
      content_hash: string | null;
      updated_at: Date;
      language: string | null;
      kind: string | null;
      output_meta: Record<string, unknown> | null;
    };

    const rowsByIdentity = new Map<string, Map<string, ChunkRow>>();
    const rowsByUniqueSource = new Map<string, ChunkRow>();
    const addIdentity = (key: string | null | undefined, row: ChunkRow) => {
      if (!key) return;
      const matches = rowsByIdentity.get(key) ?? new Map<string, ChunkRow>();
      matches.set(row.id, row);
      rowsByIdentity.set(key, matches);
    };
    const addRowIdentities = (row: ChunkRow) => {
      const keys = [
        row.id,
        (row.metadata?.packet_key as string | undefined) || row.id,
        (row.output_meta?.packet_key as string | undefined) || null,
        (row.metadata?.symbol_version_id as string | undefined) || null,
        (row.output_meta?.symbol_version_id as string | undefined) || null,
        (row.metadata?.tree_node_id as string | undefined) || null,
        (row.output_meta?.tree_node_id as string | undefined) || null,
        row.qdrant_id || null,
      ].filter((value): value is string => Boolean(value));
      for (const key of keys) addIdentity(key, row);
    };
    const exactRows = [...primaryResult.rows, ...exactResult.rows] as ChunkRow[];
    const fallbackRows = unambiguousFallbackRows as ChunkRow[];
    for (const row of exactRows) addRowIdentities(row);
    for (const row of fallbackRows) {
      addRowIdentities(row);
      if (row.source_ref) rowsByUniqueSource.set(row.source_ref, row);
    }
    const rowsById = new Map([...exactRows, ...fallbackRows].map((row) => [row.id, row]));
    const rows = [...rowsById.values()];

    // Recheck the packet membership and producer in PostgreSQL before admitting
    // a qualified executor result. A row checksum alone does not prove membership.
    const qualifiedIds = [...new Set(candidates.filter(c => c.lineageBindingChecksum)
      .map(c => c.physicalChunkRowId).filter((id): id is string => Boolean(id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))))];
    const scopeBindings = expected?.repositorySourceBindings;
    const bindingFilter = scopeBindings === undefined ? sql`b.repo_id = 'deeds-web-app'`
      : scopeBindings.length ? sql`(${sql.join(scopeBindings.map(binding =>
        sql`(b.repo_id = ${binding.repositoryId} AND b.canonical_source_ref = ${binding.sourceRef})`), sql` OR `)})`
      : sql`FALSE`;
    const membershipResult = qualifiedIds.length ? await db.execute(sql`
      SELECT l.chunk_row_id::text AS row_id, l.packet_key, l.canonical_chunk_id,
             l.source_ref, l.source_revision, b.repo_id, p.workspace_revision_key AS workspace_revision,
             p.lineage_binding_checksum, l.lineage_producer_revision
      FROM public.atlas_packet_chunk_lineage l
      JOIN public.atlas_packets p ON p.packet_key = l.packet_key
        AND p.source_ref = l.source_ref AND p.source_revision = l.source_revision
      JOIN public.atlas_workspace_source_bindings b ON ${bindingFilter}
        AND b.canonical_source_ref = l.source_ref AND b.source_revision = l.source_revision
        AND b.workspace_revision = p.workspace_revision_key
      WHERE l.chunk_row_id = ANY(${sql`ARRAY[${valueList(qualifiedIds)}]::uuid[]`})
        AND l.revision_status = 'PROVEN' AND l.membership_status IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER')
    `) : { rows: [] as unknown[] };
    const memberships = membershipResult.rows as Array<Record<string, unknown>>;

    const proof: HydrationProofSummary = {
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
    };

    const bumpReason = (reason: string) => {
      proof.validationReasons[reason] = (proof.validationReasons[reason] ?? 0) + 1;
    };

    // Map candidates to envelopes, preserving order
    const envelopes: FeatureEnvelope[] = [];
    for (const candidate of candidates) {
      if (scopeBindings !== undefined && (!candidate.lineageBindingChecksum || !candidate.physicalChunkRowId)) {
        proof.canonicalJoinMissingCount += 1;
        bumpReason('scoped_lineage_required');
        proof.candidateResolutions.push({ packetKey: candidate.packetKey, symbolVersionId: candidate.symbolVersionId ?? null,
          sourceRef: candidate.sourceRef, status: 'REVISION_REJECTED', reason: 'SCOPED_LINEAGE_REQUIRED' });
        continue;
      }
      const identityKeys = [...new Set(candidate.lineageBindingChecksum
        ? [candidate.physicalChunkRowId].filter((value): value is string => Boolean(value))
        : [
        candidate.physicalChunkRowId,
        candidate.packetId,
        candidate.id,
        candidate.symbolVersionId,
        candidate.packetKey,
        candidate.treeNodeId,
      ].filter((value): value is string => Boolean(value)))];
      const identityMatches = new Map<string, ChunkRow>();
      for (const key of identityKeys) {
        for (const [id, row] of rowsByIdentity.get(key) ?? []) identityMatches.set(id, row);
      }
      if (identityMatches.size > 1) {
        proof.candidateResolutions.push({
          packetKey: candidate.packetKey,
          symbolVersionId: candidate.symbolVersionId ?? null,
          sourceRef: candidate.sourceRef,
          status: 'AMBIGUOUS_IDENTITY',
          reason: 'MULTIPLE_EXACT_IDENTITY_ROWS',
        });
        proof.canonicalJoinMissingCount += 1;
        bumpReason('ambiguous_identity');
        continue;
      }
      const exactRow = identityMatches.values().next().value as ChunkRow | undefined;
      const sourceRow = !candidate.functionRegistryEvidence && !candidate.lineageBindingChecksum && candidate.sourceRef
        ? rowsByUniqueSource.get(candidate.sourceRef)
        : undefined;
      const row = exactRow ?? sourceRow;
      const matchedBy = exactRow ? 'EXACT_IDENTITY' as const : sourceRow ? 'UNIQUE_SOURCE_REF' as const : undefined;
      if (!row) {
        if (candidate.sourceRef && ambiguousSourceRefs.has(candidate.sourceRef)) {
          // More than one row shares this source_ref and no exact id/packet_key
          // match resolved it. Do NOT guess — surface the ambiguity distinctly
          // from a genuine missing-row case so it can be triaged separately
          // (this is a data-quality symptom, not a hydration bug).
          bumpReason('ambiguous_source_ref');
          proof.candidateResolutions.push({
            packetKey: candidate.packetKey,
            symbolVersionId: candidate.symbolVersionId ?? null,
            sourceRef: candidate.sourceRef,
            status: 'AMBIGUOUS_SOURCE_REF',
            reason: 'SOURCE_REF_MATCHES_MULTIPLE_ROWS',
          });
          console.warn('[hydrate:ambiguous_source_ref]', {
            sourceRef: candidate.sourceRef,
            packetKey: candidate.packetKey,
            scoreSource: candidate.scoreSource,
          });
          continue;
        }
        proof.canonicalJoinMissingCount += 1;
        bumpReason('canonical_join_missing');
        // DIAGNOSTIC (session 188D): record exactly which candidate/predicate failed
        console.warn('[hydrate:canonical_join_missing]', {
          sourceRef: candidate.sourceRef,
          packetKey: candidate.packetKey,
          symbolVersionId: candidate.symbolVersionId,
          candidateKey: identityKeys[0] ?? candidate.packetKey,
          scoreSource: candidate.scoreSource,
          rowsByUniqueSourceHasSourceRef: rowsByUniqueSource.has(candidate.sourceRef),
          rowsByIdentityHasCandidateIdentity: identityKeys.some((key) => rowsByIdentity.has(key)),
          rowsByIdentityHasPacketKey: rowsByIdentity.has(candidate.packetKey),
          totalRowsFetched: rows.length,
        });
        proof.candidateResolutions.push({
          packetKey: candidate.packetKey,
          symbolVersionId: candidate.symbolVersionId ?? null,
          sourceRef: candidate.sourceRef,
          status: 'CANONICAL_JOIN_MISSING',
          reason: 'NO_EXACT_IDENTITY_OR_UNIQUE_SOURCE_REF',
        });
        continue;
      }

      const resolution = {
        packetKey: candidate.packetKey,
        symbolVersionId: candidate.symbolVersionId ?? null,
        sourceRef: candidate.sourceRef,
        matchedBy,
        rowId: row.id,
      };

      const rowIdentity = extractRowIdentity(row);
      let verifiedContentHash: string | null = null;
      if (candidate.contentHashRecipe === 'fullrepo-source-ordinal-content-sha256-v1') {
        const prefix = `fullrepo:${candidate.sourceRef}:`;
        const ordinal = candidate.canonicalChunkId?.startsWith(prefix) ? candidate.canonicalChunkId.slice(prefix.length) : '';
        if (/^(0|[1-9][0-9]*)$/.test(ordinal) && Number(ordinal) <= 0xffffffff && row.content !== null &&
            row.content_hash_scope === 'chunk' && row.content_hash_algorithm === 'sha256' && row.content_hash_version === 1) {
          const hash = createHash('sha256').update(`${candidate.sourceRef}:${ordinal}:${row.content}`, 'utf8').digest('hex');
          if (row.content_hash?.replace(/^sha256:/, '') === hash) verifiedContentHash = `sha256:${hash}`;
        }
      }
      if (candidate.lineageBindingChecksum && (
        !candidate.physicalChunkRowId || row.id !== candidate.physicalChunkRowId ||
        !candidate.canonicalChunkId || row.chunk_id !== candidate.canonicalChunkId ||
        candidate.contentHashRecipe !== 'fullrepo-source-ordinal-content-sha256-v1' ||
        !verifiedContentHash || verifiedContentHash !== candidate.content_hash ||
        row.lineage_binding_checksum !== candidate.lineageBindingChecksum ||
        !candidate.sourceRevision || rowIdentity.sourceRevision !== candidate.sourceRevision ||
        !candidate.workspaceRevision || rowIdentity.workspaceRevision !== candidate.workspaceRevision ||
        row.source_ref !== candidate.sourceRef ||
        memberships.filter(m => m.row_id === candidate.physicalChunkRowId).length !== 1 ||
        !memberships.some(m => m.row_id === candidate.physicalChunkRowId && m.packet_key === candidate.packetKey &&
          m.canonical_chunk_id === candidate.canonicalChunkId && m.source_ref === candidate.sourceRef &&
          (scopeBindings === undefined || scopeBindings.some(binding => binding.repositoryId === m.repo_id && binding.sourceRef === m.source_ref)) &&
          m.source_revision === candidate.sourceRevision && m.workspace_revision === candidate.workspaceRevision &&
          m.lineage_binding_checksum === candidate.lineageBindingChecksum &&
          m.lineage_producer_revision === candidate.lineageProducerRevision)
      )) {
        proof.canonicalJoinMissingCount += 1;
        bumpReason('qualified_lineage_readback_mismatch');
        proof.candidateResolutions.push({ ...resolution, status: 'REVISION_REJECTED', reason: 'QUALIFIED_LINEAGE_READBACK_MISMATCH' });
        continue;
      }
      // Physical lineage columns and legacy mirrors must agree when both exist.
      const mirrorIdentity = extractRowIdentity({ ...row, source_revision: null, workspace_revision: null });
      if ((row.source_revision && mirrorIdentity.sourceRevision && row.source_revision !== mirrorIdentity.sourceRevision) ||
          (row.workspace_revision && mirrorIdentity.workspaceRevision && row.workspace_revision !== mirrorIdentity.workspaceRevision)) {
        bumpReason('physical_revision_mirror_mismatch');
        proof.candidateResolutions.push({ ...resolution, status: 'REVISION_REJECTED', reason: 'PHYSICAL_REVISION_MIRROR_MISMATCH' });
        continue;
      }

      // A function-registry candidate carries source and workspace identity, but that
      // candidate-side claim is not a substitute for the joined PostgreSQL row. Keep
      // registry-backed structural evidence out unless the authority row confirms both.
      if (candidate.functionRegistryEvidence
        && (!candidate.workspaceRevision || !rowIdentity.workspaceRevision
          || rowIdentity.workspaceRevision !== candidate.workspaceRevision)) {
        proof.workspaceRevisionRejectedCount += 1;
        bumpReason('registry_workspace_revision_unconfirmed');
        proof.candidateResolutions.push({
          ...resolution,
          status: 'REVISION_REJECTED',
          reason: 'REGISTRY_WORKSPACE_REVISION_UNCONFIRMED',
        });
        continue;
      }
      if (candidate.functionRegistryEvidence
        && (!candidate.sourceRevision || !rowIdentity.sourceRevision
          || rowIdentity.sourceRevision !== candidate.sourceRevision)) {
        proof.sourceRevisionRejectedCount += 1;
        bumpReason('registry_source_revision_unconfirmed');
        proof.candidateResolutions.push({
          ...resolution,
          status: 'REVISION_REJECTED',
          reason: 'REGISTRY_SOURCE_REVISION_UNCONFIRMED',
        });
        continue;
      }

      if (expected?.workspaceId && rowIdentity.workspaceId && rowIdentity.workspaceId !== expected.workspaceId) {
        proof.workspaceRejectedCount += 1;
        bumpReason('workspace_mismatch');
        proof.candidateResolutions.push({ ...resolution, status: 'REVISION_REJECTED', reason: 'WORKSPACE_MISMATCH' });
        continue;
      }
      if (expected?.workspaceRevision && rowIdentity.workspaceRevision && rowIdentity.workspaceRevision !== expected.workspaceRevision) {
        proof.workspaceRevisionRejectedCount += 1;
        bumpReason('workspace_revision_stale');
        proof.candidateResolutions.push({ ...resolution, status: 'REVISION_REJECTED', reason: 'WORKSPACE_REVISION_STALE' });
        continue;
      }
      if (expected?.sourceRevision && rowIdentity.sourceRevision && rowIdentity.sourceRevision !== expected.sourceRevision) {
        proof.sourceRevisionRejectedCount += 1;
        bumpReason('source_revision_stale');
        proof.candidateResolutions.push({ ...resolution, status: 'REVISION_REJECTED', reason: 'SOURCE_REVISION_STALE' });
        continue;
      }
      if (expected?.representationId && rowIdentity.representationId && rowIdentity.representationId !== expected.representationId) {
        proof.representationRejectedCount += 1;
        bumpReason('representation_mismatch');
        proof.candidateResolutions.push({ ...resolution, status: 'REVISION_REJECTED', reason: 'REPRESENTATION_MISMATCH' });
        continue;
      }
      if (expected?.representationRevision !== undefined && expected.representationRevision !== null) {
        if (rowIdentity.representationRevision !== null && rowIdentity.representationRevision !== expected.representationRevision) {
          proof.representationRevisionRejectedCount += 1;
          bumpReason('representation_revision_stale');
          proof.candidateResolutions.push({ ...resolution, status: 'REVISION_REJECTED', reason: 'REPRESENTATION_REVISION_STALE' });
          continue;
        }
      }

      try {
        const envelope = buildFeatureEnvelope({
          candidate,
          row,
          rowIdentity,
        });

        // Validate envelope shape
        FeatureEnvelopeSchema.parse(envelope);
        envelopes.push(envelope);
        proof.candidateResolutions.push({ ...resolution, status: 'HYDRATED' });
        proof.canonicalJoinedCount += 1;
        if (rowIdentity.pageRankScore !== null) {
          proof.graphScoreAttachedCount += 1;
        } else {
          proof.graphScoreMissingCount += 1;
        }
        if (row.summary && row.summary.trim()) {
          proof.summaryResolvedCount += 1;
        } else if (candidate.scoreSource === 'rg_keyword' || candidate.scoreSource === 'postgres_fts' || candidate.scoreSource === 'postgres_trigram') {
          proof.summaryStaleRejectedCount += 1;
        }
      } catch (buildError) {
        console.warn(`Failed to build envelope for candidate ${candidate.packetKey}:`, buildError);
        bumpReason('envelope_build_failed');
        proof.candidateResolutions.push({ ...resolution, status: 'ENVELOPE_REJECTED', reason: 'ENVELOPE_BUILD_FAILED' });
        continue;
      }
    }

    return { envelopes, proof };
  } catch (error) {
    console.error('Hydration failed:', error);
    throw error;
  }
}

/**
 * Build a single FeatureEnvelope from candidate + database row
 */
function buildFeatureEnvelope(input: {
  candidate: FusedCandidate;
  row: {
    source_revision?: string | null;
    workspace_revision?: string | null;
    id: string;
    qdrant_id: string | null;
    relative_path: string;
    source_ref: string | null;
    symbol: string | null;
    summary: string | null;
    content: string | null;
    semantic_tags: string[] | null;
    metadata: Record<string, unknown> | null;
    domain: string | null;
    som_cluster: number | null;
    page_rank_score: number | null;
    community_id: number | null;
    content_hash: string | null;
    updated_at: Date;
    language: string | null;
    kind: string | null;
  };
  rowIdentity: {
    workspaceId: string | null;
    workspaceRevision: string | null;
    sourceRevision: string | null;
    representationId: string | null;
    representationRevision: number | null;
    symbolVersionId: string | null;
    stableSymbolId: string | null;
    treeNodeId: string | null;
    pageRankScore: number | null;
  };
}): FeatureEnvelope {
  const { candidate, row, rowIdentity } = input;
  const dense = buildDenseSignal(candidate, row.qdrant_id);
  const lexical = buildLexicalSignal(candidate);
  const normalizedDomainClass = normalizeDomainClass(row.domain);
  const retrievalScore = asFiniteNumber(candidate.score);
  const fusionScore = asFiniteNumber(candidate.fusionScore);
  const fusionRank = asFiniteNumber(candidate.rankBefore, 1);

  return {
    ...(row.metadata || {}),
    // Canonical identity (source_ref is the primary key from retrieval)
    chunk_id: row.id,
    packet_key: (row.metadata?.packet_key as string) || candidate.packetKey || row.id,
    symbol_version_id: rowIdentity.symbolVersionId
      || (!candidate.functionRegistryEvidence ? candidate.symbolVersionId : undefined),
    source_ref: row.source_ref || row.relative_path,
    content_hash: row.content_hash || '',
    workspace_revision: rowIdentity.workspaceRevision || candidate.workspaceRevision || null,
    source_revision: rowIdentity.sourceRevision || candidate.sourceRevision || null,
    representation_id: rowIdentity.representationId || candidate.representationId || null,
    representation_revision: rowIdentity.representationRevision ?? candidate.representationRevision ?? null,
    stable_symbol_id: rowIdentity.stableSymbolId || candidate.stableSymbolId || null,
    tree_node_id: rowIdentity.treeNodeId
      || (!candidate.functionRegistryEvidence ? candidate.treeNodeId : undefined) || undefined,
    title_id: generateTitleIdentity((row.metadata?.packet_key as string) || candidate.packetKey || row.id, {
      featureLabel: String((row.metadata?.feature_label ?? row.metadata?.feature_id ?? row.symbol ?? row.kind ?? 'packet')),
      symbolName: row.symbol || undefined,
      symbolKind: row.kind || undefined,
      domain: row.domain || undefined,
      summary: row.summary || undefined,
      sourceFilename: row.relative_path || row.source_ref || undefined,
    }).titleId,

    // Retrieved content
    summary: row.summary || '',
    keywords: row.semantic_tags || [],

    // Semantic tags are descriptive labels, not AST node identities. Only attach a
    // tree-node id when the PostgreSQL authority row actually carries one.
    tree_node_ids: rowIdentity.treeNodeId ? [rowIdentity.treeNodeId] : [],

    // Vector identity (qdrant_id is the embedding reference)
    qdrant_point_id: row.qdrant_id || null,
    dense,
    lexical,

    // Domain classification
    domain: row.domain || null,

    // Topology
    som_cluster: row.som_cluster || null,
    page_rank_score: rowIdentity.pageRankScore ?? row.page_rank_score ?? null,
    community_id: row.community_id ? String(row.community_id) : null,

    // Retrieval metadata
    retrieval_score: retrievalScore,
    retrieval_source: candidate.scoreSource,
    retrieval_sources: candidate.contributingLanes ?? [candidate.scoreSource],
    fusion_score: fusionScore,
    fusion_rank: fusionRank,

    // Validation
    gan_validated: false,

    // Timing
    created_at: new Date(row.updated_at as unknown as string | number | Date),
    updated_at: new Date(row.updated_at as unknown as string | number | Date).toISOString(),

    // Code structure
    symbol: row.symbol || undefined,
    language: row.language || undefined,
    kind: row.kind || undefined,

    // Keep the derived domain classification authoritative over metadata.
    domain_class: normalizedDomainClass,
  };
}

function normalizeDomainClass(domain: string | null): FeatureEnvelope['domain_class'] {
  const value = (domain || '').trim().toLowerCase();
  if (!value) return 'general';
  if (value.includes('auth')) return 'auth';
  if (value.includes('ui') || value.includes('frontend') || value.includes('svelte')) return 'ui';
  if (value.includes('retriev')) return 'retrieval';
  if (value.includes('network') || value.includes('grpc') || value.includes('mcp')) return 'network';
  if (value.includes('db') || value.includes('sql') || value.includes('postgres') || value.includes('atlas_packets')) return 'database';
  if (value.includes('cache') || value.includes('redis') || value.includes('valkey')) return 'cache';
  if (value.includes('agent') || value.includes('acp') || value.includes('gsd')) return 'agent';
  if (value.includes('graph') || value.includes('neo4j') || value.includes('pagerank')) return 'graph';
  if (value.includes('ml') || value.includes('embed') || value.includes('rerank') || value.includes('qdrant')) return 'ml';
  return 'general';
}

/**
 * Hydrate a single candidate for testing or cache operations
 */
export async function hydrateSingleCandidate(
  candidate: FusedCandidate,
): Promise<FeatureEnvelope | null> {
  const envelopes = await hydrateCandidates([candidate]);
  return envelopes[0] ?? null;
}
