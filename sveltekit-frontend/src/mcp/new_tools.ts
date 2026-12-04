// @ts-nocheck
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { extractDocumentNative } from '../lib/server/langextract/native.js';
import { traceRerank } from '../lib/server/ai/trace-reranker.js';
import { lookupWikiNotes } from '../lib/server/graph/graph-intel.js';
import { archiveSynthesisMemory } from '../lib/server/indexer/synthesis-memory-archiver.js';
import { generateEmbedding } from '../lib/server/grpc/embedding-client.js';
import { formatEmbeddingGemmaInputV1 } from '../lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';
import { buildFeaturePrefetchContext } from './context-prefetch.js';
import type { FeaturePrefetchContextResult } from './context-prefetch.js';
import { DispatcherMiddleware } from './dispatcher-middleware.js';
import { generateSessionId, createToolWithDispatcher } from './dispatcher-tool-integration.js';
import { atlasContextInputSchema, atlasGetChunkInputSchema, serializeBoundedReadResult, traceSearchInputSchema } from './read-tool-bounds.js';
import { EG2_MRL_COLLECTION_V1, resolveEg2MrlProjectionBinding } from '../lib/server/representations/representation-registry-service.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  recipeFromCompileReceiptV1,
  validateGpuLeaseV1,
  validateWorkerHealthV1,
} from '../../../scripts/atlas/lib/eg2-reembed-batch-v1.mjs';

export function l2NormalizePrefixV1(vec: readonly number[], dim: number): number[] | null {
  if (vec.length < dim) return null;
  const slice = vec.slice(0, dim);
  let sumSq = 0;
  for (let i = 0; i < slice.length; i++) sumSq += slice[i] * slice[i];
  const norm = Math.sqrt(sumSq);
  if (!Number.isFinite(norm) || norm <= 0) return null;
  return slice.map((v) => v / norm);
}

export type AtlasQueryEg2GateResultV1 =
  | { mode: 'legacy_semantic_768'; ok: true }
  | { mode: 'eg2_768'; ok: true; projectionRevision: string }
  | { mode: 'eg2_768'; ok: false; error: 'EG2_WORKSPACE_AND_REPRESENTATION_REQUIRED' | 'EG2_MRL_PROJECTION_BINDING_MISSING' | 'EG2_MRL_PROJECTION_REGISTRY_UNAVAILABLE' };

export async function evaluateAtlasQueryEg2GateV1(
  input: {
    representationId?: 'semantic_768' | 'eg2_768';
    admittedWorkspaceRevision?: string;
    semanticRepresentationRevision?: string;
  },
  resolveBinding: typeof resolveEg2MrlProjectionBinding = resolveEg2MrlProjectionBinding,
): Promise<AtlasQueryEg2GateResultV1> {
  if (input.representationId !== 'eg2_768') {
    return { mode: 'legacy_semantic_768', ok: true };
  }
  const workspaceRevision = input.admittedWorkspaceRevision?.trim();
  const representationId = input.semanticRepresentationRevision?.trim();
  if (!workspaceRevision || !representationId) {
    return { mode: 'eg2_768', ok: false, error: 'EG2_WORKSPACE_AND_REPRESENTATION_REQUIRED' };
  }
  try {
    const binding = await resolveBinding({
      workspaceRevision,
      representationId,
      representationRevision: 1,
      embeddingModelId: 'google/embeddinggemma-2',
      embeddingModelRevision: 'embeddinggemma2.corpus-document.path-title-512.v1',
    });
    if (!binding) {
      return { mode: 'eg2_768', ok: false, error: 'EG2_MRL_PROJECTION_BINDING_MISSING' };
    }
    return { mode: 'eg2_768', ok: true, projectionRevision: binding.projectionRevision };
  } catch {
    return { mode: 'eg2_768', ok: false, error: 'EG2_MRL_PROJECTION_REGISTRY_UNAVAILABLE' };
  }
}

export async function encodeEg2QueryVectorV1(
  query: string,
  options?: {
    embedUrl?: string;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    admission?: {
      expectedOwner: string;
      expectedModelId: string;
      expectedArtifactManifestSha256: string;
      lease: unknown;
      compileReceiptBytes: Uint8Array;
      compileReceiptSha256: string;
    };
  }
): Promise<
  | { ok: true; vector: number[] }
  | { ok: false; error: 'EG2_QUERY_ENCODER_UNAVAILABLE' | 'EG2_QUERY_ENCODER_NOT_ADMITTED' | 'EG2_QUERY_ENCODER_MODEL_MISMATCH' | 'EG2_QUERY_ENCODER_WORKER_MISMATCH' | 'EG2_INVALID_QUERY_VECTOR_DIMENSIONS' }
> {
  const embedUrl = (options?.embedUrl ?? process.env.EG2_EMBED_URL ?? 'http://127.0.0.1:18094').replace(/\/+$/, '');
  const fetchFn = options?.fetchImpl ?? fetch;
  const formatted = formatEmbeddingGemmaInputV1({ mode: 'code_retrieval_query', text: query }).formattedText;
  let admissionValidated = false;

  try {
    const configured = options?.admission ?? (() => {
      const expectedOwner = process.env.EG2_GPU_LEASE_OWNER?.trim();
      const expectedModelId = process.env.EG2_SERVER_MODEL_ID?.trim();
      const expectedArtifactManifestSha256 = process.env.EG2_ARTIFACT_MANIFEST_SHA256?.trim().toLowerCase();
      const receiptPath = process.env.EG2_COMPILE_RECEIPT_PATH?.trim();
      const receiptSha256 = process.env.EG2_COMPILE_RECEIPT_SHA256?.trim();
      const leasePath = process.env.ATLAS_GPU_LEASE_PATH?.trim();
      if (!expectedOwner || !expectedModelId || !expectedArtifactManifestSha256 || !receiptPath || !receiptSha256 || !leasePath) return null;
      try {
        return {
          expectedOwner,
          expectedModelId,
          expectedArtifactManifestSha256,
          lease: JSON.parse(readFileSync(path.resolve(leasePath), 'utf8').replace(/^\uFEFF/, '')),
          compileReceiptBytes: readFileSync(path.resolve(receiptPath)),
          compileReceiptSha256: receiptSha256,
        };
      } catch {
        return null;
      }
    })();
    if (!configured) return { ok: false, error: 'EG2_QUERY_ENCODER_NOT_ADMITTED' };
    if (!/^[a-f0-9]{64}$/.test(configured.expectedArtifactManifestSha256)) {
      return { ok: false, error: 'EG2_QUERY_ENCODER_NOT_ADMITTED' };
    }
    const lease = validateGpuLeaseV1(configured.lease, { expectedOwner: configured.expectedOwner });
    const recipe = recipeFromCompileReceiptV1(configured.compileReceiptBytes, configured.compileReceiptSha256);
    admissionValidated = true;
    const healthResponse = await fetchFn(`${embedUrl}/health`, {
      signal: AbortSignal.timeout(options?.timeoutMs ?? 5_000),
    });
    if (!healthResponse.ok) return { ok: false, error: 'EG2_QUERY_ENCODER_UNAVAILABLE' };
    const health = await healthResponse.json() as Record<string, any>;
    const worker = validateWorkerHealthV1(health, {
      expectedModelId: configured.expectedModelId,
      recipe,
      expectedMaxTokens: 512,
    });
    if (
      worker.instanceId !== lease.workerInstanceId ||
      health.artifact_manifest_sha256 !== configured.expectedArtifactManifestSha256 ||
      health.artifacts?.manifest_sha256 !== configured.expectedArtifactManifestSha256 ||
      health.gpu_lease_valid !== true ||
      health.gpu_lease_id !== lease.leaseId ||
      health.gpu_lease_generation !== lease.generation ||
      health.gpu_identity !== lease.gpuIdentity ||
      health.gpu_worker_instance_id !== lease.workerInstanceId
    ) {
      return { ok: false, error: 'EG2_QUERY_ENCODER_WORKER_MISMATCH' };
    }
    const res = await fetchFn(`${embedUrl}/embed`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        texts: [formatted],
        dims: [768],
        expected_artifact_manifest_sha256: configured.expectedArtifactManifestSha256,
      }),
      signal: AbortSignal.timeout(options?.timeoutMs ?? 5_000),
    });
    if (!res.ok) {
      return { ok: false, error: 'EG2_QUERY_ENCODER_UNAVAILABLE' };
    }
    const payload = (await res.json()) as {
      model_id?: string;
      instance_id?: string;
      artifact_manifest_sha256?: string;
      tokenizer_sha256?: string;
      gpu_lease_id?: string;
      gpu_lease_generation?: number;
      gpu_identity?: string;
      embeddings?: Record<string, number[][]> | number[][];
      vectors?: number[][];
    };
    if (payload.model_id !== worker.modelId) {
      return { ok: false, error: 'EG2_QUERY_ENCODER_MODEL_MISMATCH' };
    }
    if (
      payload.instance_id !== worker.instanceId ||
      payload.artifact_manifest_sha256 !== configured.expectedArtifactManifestSha256 ||
      payload.tokenizer_sha256 !== worker.artifacts.tokenizer_sha256 ||
      payload.gpu_lease_id !== lease.leaseId ||
      payload.gpu_lease_generation !== lease.generation ||
      payload.gpu_identity !== lease.gpuIdentity
    ) {
      return { ok: false, error: 'EG2_QUERY_ENCODER_WORKER_MISMATCH' };
    }
    const vec = Array.isArray(payload.embeddings)
      ? payload.embeddings[0]
      : Array.isArray(payload.embeddings?.['768'])
        ? payload.embeddings['768'][0]
        : Array.isArray(payload.vectors)
          ? payload.vectors[0]
          : null;
    if (!Array.isArray(vec) || vec.length !== 768 || vec.some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
      return { ok: false, error: 'EG2_INVALID_QUERY_VECTOR_DIMENSIONS' };
    }
    let normSquared = 0;
    for (const value of vec) normSquared += value * value;
    if (!Number.isFinite(normSquared) || normSquared <= 0) {
      return { ok: false, error: 'EG2_INVALID_QUERY_VECTOR_DIMENSIONS' };
    }
    return { ok: true, vector: vec };
  } catch {
    return {
      ok: false,
      error: admissionValidated ? 'EG2_QUERY_ENCODER_UNAVAILABLE' : 'EG2_QUERY_ENCODER_NOT_ADMITTED',
    };
  }
}

/**
 * Register new agentic tools for organizing messy text and advanced retrieval.
 * These tools leverage the native TS LangExtract + TurboQuant Reranker.
 *
 * All tool handlers are wrapped with the dispatcher middleware for automatic
 * state tracking, audit logging, and agent learning integration.
 *
 * Canonical surface uses `kb.*` prefix plus the named tool `trace.kag_search`
 * (per §10 of the dev guide — registered unconditionally as a thin alias of
 * `kb.trace_search`).
 *
 * Bare-name aliases (`trace_search`, `wiki_note_lookup`) are registered only
 * when `enableLegacy` is true (driven by `MCP_LEGACY_ALIASES=true`).
 *
 * Note: the full KAG-DAG implementation of `trace.kag_search` lives in
 * `tools/trace-kag.tool.ts` and is mounted by `server-fastmcp.ts` (a separate
 * server). If both servers ever merge, that richer impl registers later and
 * shadows the thin alias — name resolves either way.
 */
export function registerNewTools(
  server: McpServer,
  config: { rerankUrl: string; pgPool?: import('pg').Pool },
  dispatcherMiddleware: DispatcherMiddleware,
  enableLegacy = false
) {
  type AtlasChunkCard = {
    chunkId: string;
    rank: number;
    sourceRef: string;
    kind: 'source' | 'agents-md' | 'notecard';
    summary: string;
    score: number;
  };

  function normalizeCompactScore(score: number | undefined): number {
    if (typeof score !== 'number' || Number.isNaN(score)) return 0;
    if (score <= 1) return Math.max(0, Math.min(1, score));
    return Math.max(0, Math.min(1, score / 100));
  }

  function compactText(value: string, limit = 220): string {
    const text = value.replace(/\s+/g, ' ').trim();
    return text.length > limit ? `${text.slice(0, limit - 3)}...` : text;
  }

  function buildAtlasCompactContext(packet: FeaturePrefetchContextResult) {
    const candidateChunks = [
      ...packet.knowledgeDelta.slice(0, 4).map((delta) => ({
        sourceRef: delta.filePath,
        kind: 'source' as const,
        summary: compactText(delta.reasons.join(' · '), 220),
        score: Number((1 - delta.deltaScore).toFixed(3)),
      })),
      ...packet.directoryContexts.slice(0, 2).map((context) => ({
        sourceRef: context.agentsMd?.resolvedPath ?? context.dir,
        kind: (context.agentsMd ? 'agents-md' : 'source') as 'agents-md' | 'source',
        summary: compactText(context.summary, 220),
        score: Number(normalizeCompactScore(context.score).toFixed(3)),
      })),
      ...packet.notecardHits.slice(0, 2).map((hit) => ({
        sourceRef: hit.source_path,
        kind: 'notecard' as const,
        summary: compactText(hit.context_text, 220),
        score: Number(normalizeCompactScore(hit.score).toFixed(3)),
      })),
    ];

    const chunkIndex: AtlasChunkCard[] = [...candidateChunks]
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((chunk, rank) => ({
        chunkId: `${rank + 1}:${chunk.kind}:${chunk.sourceRef}`,
        rank: rank + 1,
        ...chunk,
      }));
    const topChunks = chunkIndex;
    const sourceRefs = packet.sourceRefs.slice(0, 5);

    const summaryParts = [
      packet.directoryContexts[0]
        ? `dir ${packet.directoryContexts[0].dir}: ${compactText(packet.directoryContexts[0].summary, 120)}`
        : null,
      packet.communityContexts[0]
        ? `community ${packet.communityContexts[0].id}: ${compactText(packet.communityContexts[0].summary, 120)}`
        : null,
      packet.notecardHits[0]
        ? `notecard ${packet.notecardHits[0].source_path}: ${compactText(packet.notecardHits[0].context_text, 120)}`
        : null,
      packet.knowledgeDelta[0] ? `recent ${packet.knowledgeDelta[0].filePath}` : null,
    ].filter((part): part is string => Boolean(part));

    const suggestedFiles = Array.from(
      new Map(
        packet.prefetchTargets
          .filter((target) => target.kind === 'source' || target.kind === 'agents-md')
          .map((target) => [
            target.path,
            {
              path: target.path,
              score: Number(target.score.toFixed(3)),
              reason: target.reasons[0] ?? 'prefetch',
            },
          ])
      ).values()
    ).slice(0, 5);

    const retrievalPath = [
      'atlas.compact_context',
      'context.prefetch_feature_context',
      packet.directoryContexts.length ? 'directory-kag' : null,
      packet.communityContexts.length ? 'community-graph' : null,
      packet.notecardHits.length ? 'notecards' : null,
      packet.sourceRefs.length ? 'source-refs' : null,
    ].filter((part): part is string => Boolean(part));

    return {
      query: packet.query,
      summary:
        summaryParts.length > 0 ? summaryParts.join(' | ') : `Compact context for ${packet.query}`,
      chunk_index: chunkIndex,
      top_chunks: topChunks,
      sourceRefs,
      suggested_files: suggestedFiles,
      confidence: Number((topChunks[0]?.score ?? 0).toFixed(3)),
      retrieval_path: retrievalPath,
      tool_trace: retrievalPath,
    };
  }

  type AtlasPrefetchInput = {
    path?: string;
    query: string;
    limit: number;
    activityLimit: number;
    includeCommunity: boolean;
    includeNotecards: boolean;
    includeAgentsMd: boolean;
  };

  const atlasPrefetchInputSchema = atlasContextInputSchema;

  async function loadAtlasCompactContext(options: AtlasPrefetchInput) {
    const packet = await buildFeaturePrefetchContext(options);
    return buildAtlasCompactContext(packet);
  }

  // == kb.organize_messy_text ==================================================

  const sessionId_organize = generateSessionId();
  server.registerTool(
    'kb.organize_messy_text',
    {
      description: 'Organize messy text into structured entities and sections.',
      inputSchema: z.object({
        text: z.string().describe('The messy text blob to organize'),
        query: z.string().optional().describe('Relevance query (e.g. "key legal facts")'),
      }),
    },
    createToolWithDispatcher(
      dispatcherMiddleware,
      'kb.organize_messy_text',
      sessionId_organize,
      async ({ text, query }) => {
      try {
        // 1. Extract using the native TS heuristic (Regex + Entity detection)
        const doc = extractDocumentNative(text, 'mcp-organize-task');

        // 2. If a query is provided, rerank the extracted entities/sections
        let organized: any = {
          entities: doc.entities,
          sections: doc.sections,
          summary: `Extracted ${doc.entities.length} entities and ${doc.sections.length} sections.`,
        };

        if (query && doc.entities.length > 0) {
          const documents = doc.entities.map((e) => `[${e.type}] ${e.text}`);
          const res = await fetch(`${config.rerankUrl}/rerank`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query, documents, top_n: 15 }),
          });

          if (res.ok) {
            const data = await res.json();
            organized.reranked_entities = data.results?.map((r: any) => ({
              ...doc.entities[r.index],
              relevance_score: r.relevance_score,
            }));
            organized.summary += ` Reranked top ${organized.reranked_entities.length} entities for query: "${query}"`;
          }
        }

        return {
          content: [{ type: 'text' as const, text: JSON.stringify(organized, null, 2) }],
        };
      } catch (err) {
        return {
          content: [{ type: 'text' as const, text: `Organization failed: ${err}` }],
          isError: true,
        };
      }
      }
    )
  );

  // == kb.extract_citations ===================================================

  const sessionId_extract = generateSessionId();
  server.registerTool(
    'kb.extract_citations',
    {
      description: 'Extract legal citations and statutes from text.',
      inputSchema: z.object({
        text: z.string().describe('Text to scan for legal citations'),
      }),
    },
    createToolWithDispatcher(
      dispatcherMiddleware,
      'kb.extract_citations',
      sessionId_extract,
      async ({ text }) => {
        const doc = extractDocumentNative(text, 'mcp-citation-task');
        const citations = doc.entities.filter((e) => e.type === 'citation' || e.type === 'statute');
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(citations, null, 2) }],
        };
      }
    )
  );

  // == kb.trace_search ========================================================

  async function handleTraceSearch({
    query,
    limit,
    intent,
    representationId,
    admittedWorkspaceRevision,
    semanticRepresentationRevision,
  }: {
    query: string;
    limit: number;
    intent?: string[];
    representationId?: 'semantic_768' | 'eg2_768';
    admittedWorkspaceRevision?: string;
    semanticRepresentationRevision?: string;
  }, executionContext) {
    try {
      const eg2Gate = await evaluateAtlasQueryEg2GateV1({
        representationId,
        admittedWorkspaceRevision,
        semanticRepresentationRevision,
      });
      if (!eg2Gate.ok) {
        return {
          content: [{ type: 'text' as const, text: serializeBoundedReadResult({ ok: false, error: eg2Gate.error, representationId: 'eg2_768', canonicalAuthority: false }) }],
          isError: true,
        };
      }

      // P5: Explicit `eg2_768` requests encode via the compatible EG2 query encoder (:18094)
      // and route through `atlas_codebase_eg2_mrl_v1` (256D prefetch -> 768D rescore) + PG18
      // `codebase_chunk_index` join-back; never fall back to legacy `codebase_chunks_768` or Ollama.
      if (eg2Gate.mode === 'eg2_768') {
        const eg2Enc = await encodeEg2QueryVectorV1(query);
        if (!eg2Enc.ok) {
          return {
            content: [{ type: 'text' as const, text: serializeBoundedReadResult({ ok: false, error: eg2Enc.error, representationId: 'eg2_768', canonicalAuthority: false }) }],
            isError: true,
          };
        }
        const v256 = l2NormalizePrefixV1(eg2Enc.vector, 256);
        const v768 = l2NormalizePrefixV1(eg2Enc.vector, 768);
        if (!v256 || !v768) {
          return {
            content: [{ type: 'text' as const, text: serializeBoundedReadResult({ ok: false, error: 'EG2_INVALID_QUERY_VECTOR_DIMENSIONS', representationId: 'eg2_768', canonicalAuthority: false }) }],
            isError: true,
          };
        }
        const qdrantUrl = (process.env.QDRANT_URL ?? 'http://127.0.0.1:6333').replace(/\/+$/, '');
        const filter = {
          must: [
            { key: 'workspace_revision', match: { value: admittedWorkspaceRevision } },
            { key: 'representation_id', match: { value: semanticRepresentationRevision } },
            { key: 'representation_revision', match: { value: eg2Gate.projectionRevision } },
            { key: 'is_current', match: { value: true } },
          ],
        };
        const qRes = await fetch(`${qdrantUrl}/collections/${EG2_MRL_COLLECTION_V1}/points/query`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            prefetch: { query: v256, using: 'eg2_256', filter, limit: Math.max(limit * 4, 20) },
            query: v768,
            using: 'eg2_768',
            filter,
            limit,
            with_payload: true,
          }),
          signal: AbortSignal.timeout(10_000),
        });
        if (!qRes.ok) {
          return {
            content: [{ type: 'text' as const, text: serializeBoundedReadResult({ ok: false, error: `EG2_QDRANT_HTTP_${qRes.status}`, collection: EG2_MRL_COLLECTION_V1, canonicalAuthority: false }) }],
            isError: true,
          };
        }
        const qData = (await qRes.json()) as { result?: { points?: Array<{ id: string; score: number; payload?: Record<string, unknown> }> } };
        const qPoints = qData.result?.points ?? [];
        const chunkIds = qPoints
          .map((pt) => String(pt.payload?.chunk_id ?? ''))
          .filter((id) => /^[0-9a-f-]{36}$/i.test(id));
        const byChunkId = new Map<string, { relative_path: string; content: string }>();
        if (config.pgPool && chunkIds.length > 0) {
          const rows = await config.pgPool.query(
            `SELECT id::text AS id, relative_path, content FROM codebase_chunk_index WHERE id = ANY($1::uuid[])`,
            [chunkIds],
          );
          for (const row of rows.rows) {
            if (row.content) byChunkId.set(String(row.id), { relative_path: String(row.relative_path), content: String(row.content) });
          }
        }
        if (qPoints.length > 0 && byChunkId.size === 0) {
          return {
            content: [{ type: 'text' as const, text: serializeBoundedReadResult({ ok: false, error: 'EG2_CANONICAL_JOIN_BACK_FAILED', candidateCount: qPoints.length, joinedCount: 0, canonicalAuthority: false }) }],
            isError: true,
          };
        }
        const eg2Results = qPoints.map((pt) => {
          const chunkId = String(pt.payload?.chunk_id ?? '');
          const pgRow = byChunkId.get(chunkId);
          return {
            id: pt.id,
            chunkId,
            score: pt.score,
            path: pgRow?.relative_path ?? String(pt.payload?.source_ref ?? ''),
            content: (pgRow?.content ?? '').slice(0, 1000),
            representationId: 'eg2_768',
            projectionRevision: eg2Gate.projectionRevision,
            workspaceRevision: admittedWorkspaceRevision,
            canonicalAuthority: false,
          };
        });
        return {
          content: [{ type: 'text' as const, text: serializeBoundedReadResult(eg2Results) }],
        };
      }

      const emb = await generateEmbedding(query, {
        executionMode: executionContext?.policy?.mode,
        skipCacheWrite: executionContext?.policy?.cache?.populate === false,
        recordSideEffect: (entry) => executionContext?.sideEffects?.record(entry),
      });
      if (!emb) {
        return {
          content: [{ type: 'text' as const, text: serializeBoundedReadResult({ ok: false, error: 'EMBEDDING_SERVICE_UNAVAILABLE' }) }],
          isError: true,
        };
      }

      const hits = await traceRerank({
        query,
        queryEmbedding: emb,
        limit,
        intentOverride: intent,
        admittedWorkspaceRevision,
        semanticRepresentationRevision,
        executionMode: executionContext?.policy?.mode,
        recordSideEffect: (entry) => executionContext?.sideEffects?.record(entry),
      });

      // Canonical join-back: Qdrant payloads carry identity (source_ref) but
      // never full content by design — Postgres is the truth source for text.
      // Never return a Qdrant-only hit's payload.content (it's always empty/absent).
      const paths = [
        ...new Set(
          hits
            .map((h) => (h.payload?.source_ref ?? h.payload?.path) as string | undefined)
            .filter((p): p is string => !!p),
        ),
      ];
      const contentByPath = new Map<string, string>();
      if (config.pgPool && paths.length > 0) {
        const rows = await config.pgPool.query(
          `SELECT relative_path, content FROM codebase_chunk_index WHERE relative_path = ANY($1::text[])`,
          [paths],
        );
        for (const row of rows.rows) {
          if (row.content) contentByPath.set(row.relative_path, row.content);
        }
      }

      if (hits.length > 0 && paths.length > 0 && contentByPath.size === 0) {
        return {
          content: [
            {
              type: 'text' as const,
              text: serializeBoundedReadResult({
                ok: false,
                error: 'CANONICAL_JOIN_BACK_FAILED',
                candidateCount: hits.length,
                joinedCount: 0,
                samplePaths: paths.slice(0, 5).map((path) => path.slice(0, 256)),
              }),
            },
          ],
          isError: true,
        };
      }

      const results = hits.map((h) => {
        const path = (h.payload?.source_ref ?? h.payload?.path) as string | undefined;
        const content = (path && contentByPath.get(path)) ?? '';
        return {
          id: h.id,
          score: h.score,
          path,
          content: content.slice(0, 1000),
          lenses: h.lenses,
          tags: h.payload?.tags,
        };
      });

      return {
        content: [{ type: 'text' as const, text: serializeBoundedReadResult(results) }],
      };
    } catch (err) {
      return {
        content: [{ type: 'text' as const, text: serializeBoundedReadResult({ ok: false, error: 'TRACE_SEARCH_FAILED', detail: String(err).slice(0, 512) }) }],
        isError: true,
      };
    }
  }

  const sessionId_trace = generateSessionId();
  server.registerTool(
    'kb.trace_search',
    {
      description:
        'Search the hypergraph/KAG context for documents, cards, and relations matching a query.',
      inputSchema: traceSearchInputSchema,
    },
    createToolWithDispatcher(
      dispatcherMiddleware,
      'kb.trace_search',
      sessionId_trace,
      handleTraceSearch
    )
  );

  const sessionId_atlas_query = generateSessionId();
  server.registerTool(
    'atlas.query',
    {
      description:
        'Atlas alias for ranked technical search. Returns the same compact hit list as kb.trace_search for a query.',
      inputSchema: traceSearchInputSchema,
    },
    createToolWithDispatcher(
      dispatcherMiddleware,
      'atlas.query',
      sessionId_atlas_query,
      handleTraceSearch,
      'READ_ONLY'
    )
  );

  // `trace.kag_search` is registered in the standalone TRACE server with the
  // richer KAG-DAG implementation. Keep this bundle focused on the kb.* tools
  // and the legacy aliases only.

  if (enableLegacy) {
    const sessionId_trace_legacy = generateSessionId();
    server.registerTool(
      'trace_search',
      {
        description: 'DEPRECATED bare-name alias for kb.trace_search. Gated by MCP_LEGACY_ALIASES.',
        inputSchema: traceSearchInputSchema,
      },
      createToolWithDispatcher(
        dispatcherMiddleware,
        'trace_search',
        sessionId_trace_legacy,
        handleTraceSearch
      )
    );
  }

  // == kb.wiki_note_lookup ====================================================

  async function handleWikiLookup({ query, limit }: { query: string; limit: number }) {
    try {
      const notes = await lookupWikiNotes(query, limit);
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(notes, null, 2) }],
      };
    } catch (err) {
      return {
        content: [{ type: 'text' as const, text: `Wiki lookup failed: ${err}` }],
        isError: true,
      };
    }
  }

  const sessionId_wiki = generateSessionId();
  server.registerTool(
    'kb.wiki_note_lookup',
    {
      description: 'Look up notes in the wiki.',
      inputSchema: z.object({
        query: z.string().describe('Directory name, tag, or topic to look up'),
        limit: z.number().int().min(1).max(20).default(5),
      }),
    },
    createToolWithDispatcher(
      dispatcherMiddleware,
      'kb.wiki_note_lookup',
      sessionId_wiki,
      handleWikiLookup
    )
  );

  if (enableLegacy) {
    const sessionId_wiki_legacy = generateSessionId();
    server.registerTool(
      'wiki_note_lookup',
      {
        description:
          'DEPRECATED bare-name alias for kb.wiki_note_lookup. Gated by MCP_LEGACY_ALIASES.',
        inputSchema: z.object({
          query: z.string().describe('Directory name, tag, or topic to look up'),
          limit: z.number().int().min(1).max(20).default(5),
        }),
      },
      createToolWithDispatcher(
        dispatcherMiddleware,
        'wiki_note_lookup',
        sessionId_wiki_legacy,
        handleWikiLookup
      )
    );
  }

  // == kb.archive_synthesis ===================================================

  const sessionId_archive = generateSessionId();
  server.registerTool(
    'kb.archive_synthesis',
    {
      description: 'Archive a synthesis artifact.',
      inputSchema: z.object({
        title: z.string().describe('Title for the synthesis artifact'),
        content: z.string().describe('The synthesized answer or report'),
        source: z.string().describe('Provenance source (e.g. "chat:e782" or "research:query")'),
        tags: z.array(z.string()).default([]).describe('Keywords for retrieval'),
      }),
    },
    createToolWithDispatcher(
      dispatcherMiddleware,
      'kb.archive_synthesis',
      sessionId_archive,
      async ({ title, content, source, tags }) => {
        try {
          const res = await archiveSynthesisMemory({ title, content, source, tags });
          return {
            content: [{ type: 'text' as const, text: JSON.stringify(res, null, 2) }],
          };
        } catch (err) {
          return {
            content: [{ type: 'text' as const, text: `Archiving failed: ${err}` }],
            isError: true,
          };
        }
      }
    )
  );

  // == context.prefetch_feature_context ======================================

  const sessionId_prefetch = generateSessionId();
  server.registerTool(
    'context.prefetch_feature_context',
    {
      description:
        'Build a prefetch packet for the next feature edit using recent activity, directory KAG context, community graph context, AGENTS.md quick hits, and notecard search results.',
      inputSchema: z.object({
        path: z
          .string()
          .optional()
          .describe('Optional file or directory path for the feature to prefetch'),
        query: z.string().optional().describe('Optional natural-language query or feature name'),
        limit: z.number().int().min(1).max(10).default(4).describe('Max context items to return'),
        activityLimit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(24)
          .describe('How many recent activity log lines to inspect'),
        includeCommunity: z.boolean().default(true).describe('Include community graph context'),
        includeNotecards: z.boolean().default(true).describe('Include notecard search hits'),
        includeAgentsMd: z.boolean().default(true).describe('Include nearest AGENTS.md quick hits'),
      }),
    },
    createToolWithDispatcher(
      dispatcherMiddleware,
      'context.prefetch_feature_context',
      sessionId_prefetch,
      async ({
        path,
        query,
        limit,
        activityLimit,
        includeCommunity,
        includeNotecards,
        includeAgentsMd,
      }) => {
        try {
          if (!path && !query) {
            return {
              content: [
                {
                  type: 'text' as const,
                  text: 'context.prefetch_feature_context requires either path or query.',
                },
              ],
              isError: true,
            };
          }

          const packet = await buildFeaturePrefetchContext({
            path,
            query,
            limit,
            activityLimit,
            includeCommunity,
            includeNotecards,
            includeAgentsMd,
          });

          return {
            content: [{ type: 'text' as const, text: JSON.stringify(packet, null, 2) }],
          };
        } catch (err) {
          return {
            content: [
              { type: 'text' as const, text: `context.prefetch_feature_context failed: ${err}` },
            ],
            isError: true,
          };
        }
      }
    )
  );

  const sessionId_compact = generateSessionId();
  server.registerTool(
    'atlas.compact_context',
    {
      description:
        'Build a compact Atlas context packet with top chunks, sourceRefs, a compressed summary, confidence, and retrieval path.',
      inputSchema: atlasPrefetchInputSchema,
    },
    createToolWithDispatcher(
      dispatcherMiddleware,
      'atlas.compact_context',
      sessionId_compact,
      async (options) => {
        try {
          const compact = await loadAtlasCompactContext(options);
          return {
            content: [
              {
                type: 'text' as const,
                text: serializeBoundedReadResult(compact),
              },
            ],
          };
        } catch (err) {
          return {
            content: [{ type: 'text' as const, text: serializeBoundedReadResult({ ok: false, error: 'ATLAS_COMPACT_CONTEXT_FAILED', detail: String(err).slice(0, 512) }) }],
            isError: true,
          };
        }
      }
    )
  );

  const sessionId_source_refs = generateSessionId();
  server.registerTool(
    'atlas.source_refs',
    {
      description: 'Return the top sourceRefs from the compact Atlas packet.',
      inputSchema: atlasPrefetchInputSchema,
    },
    createToolWithDispatcher(
      dispatcherMiddleware,
      'atlas.source_refs',
      sessionId_source_refs,
      async (options) => {
        try {
          const compact = await loadAtlasCompactContext(options);
          return {
            content: [
              {
                type: 'text' as const,
                text: serializeBoundedReadResult({
                    query: compact.query,
                    sourceRefs: compact.sourceRefs,
                    confidence: compact.confidence,
                    retrieval_path: compact.retrieval_path,
                  }),
              },
            ],
          };
        } catch (err) {
          return {
            content: [{ type: 'text' as const, text: serializeBoundedReadResult({ ok: false, error: 'ATLAS_SOURCE_REFS_FAILED', detail: String(err).slice(0, 512) }) }],
            isError: true,
          };
        }
      }
    )
  );

  const sessionId_suggest_files = generateSessionId();
  server.registerTool(
    'atlas.suggest_files',
    {
      description: 'Return the top suggested files from the compact Atlas packet.',
      inputSchema: atlasPrefetchInputSchema,
    },
    createToolWithDispatcher(
      dispatcherMiddleware,
      'atlas.suggest_files',
      sessionId_suggest_files,
      async (options) => {
        try {
          const compact = await loadAtlasCompactContext(options);
          return {
            content: [
              {
                type: 'text' as const,
                text: serializeBoundedReadResult({
                    query: compact.query,
                    suggested_files: compact.suggested_files,
                    confidence: compact.confidence,
                    retrieval_path: compact.retrieval_path,
                  }),
              },
            ],
          };
        } catch (err) {
          return {
            content: [{ type: 'text' as const, text: serializeBoundedReadResult({ ok: false, error: 'ATLAS_SUGGEST_FILES_FAILED', detail: String(err).slice(0, 512) }) }],
            isError: true,
          };
        }
      }
    )
  );

  const sessionId_explain_trace = generateSessionId();
  server.registerTool(
    'atlas.explain_trace',
    {
      description: 'Return the compact summary and retrieval path for the current Atlas packet.',
      inputSchema: atlasPrefetchInputSchema,
    },
    createToolWithDispatcher(
      dispatcherMiddleware,
      'atlas.explain_trace',
      sessionId_explain_trace,
      async (options) => {
        try {
          const compact = await loadAtlasCompactContext(options);
          return {
            content: [
              {
                type: 'text' as const,
                text: serializeBoundedReadResult({
                    query: compact.query,
                    summary: compact.summary,
                    confidence: compact.confidence,
                    retrieval_path: compact.retrieval_path,
                    tool_trace: compact.tool_trace,
                  }),
              },
            ],
          };
        } catch (err) {
          return {
            content: [{ type: 'text' as const, text: serializeBoundedReadResult({ ok: false, error: 'ATLAS_EXPLAIN_TRACE_FAILED', detail: String(err).slice(0, 512) }) }],
            isError: true,
          };
        }
      }
    )
  );

  const sessionId_get_chunk = generateSessionId();
  server.registerTool(
    'atlas.get_chunk',
    {
      description:
        'Return a chunk from the compact Atlas chunk index, optionally prioritizing a chunkId, chunkIndex, or sourceRef.',
      inputSchema: atlasGetChunkInputSchema,
    },
    createToolWithDispatcher(
      dispatcherMiddleware,
      'atlas.get_chunk',
      sessionId_get_chunk,
      async ({ chunkId, chunkIndex, sourceRef, ...options }) => {
        try {
          const compact = await loadAtlasCompactContext(options);
          const index = compact.chunk_index;
          const prioritizedChunk = chunkId
            ? index.find((chunk) => chunk.chunkId === chunkId)
            : typeof chunkIndex === 'number'
              ? (index[chunkIndex] ?? null)
              : sourceRef
                ? index.find((chunk) => chunk.sourceRef === sourceRef)
                : (index[0] ?? null);

          return {
            content: [
              {
                type: 'text' as const,
                text: serializeBoundedReadResult({
                    query: compact.query,
                    chunkId: chunkId ?? null,
                    chunkIndex: typeof chunkIndex === 'number' ? chunkIndex : null,
                    sourceRef: sourceRef ?? null,
                    chunk: prioritizedChunk ?? null,
                    chunk_index: compact.chunk_index,
                    top_chunks: compact.top_chunks.slice(0, 5),
                    sourceRefs: compact.sourceRefs,
                    confidence: compact.confidence,
                    retrieval_path: compact.retrieval_path,
                  }),
              },
            ],
          };
        } catch (err) {
          return {
            content: [{ type: 'text' as const, text: serializeBoundedReadResult({ ok: false, error: 'ATLAS_GET_CHUNK_FAILED', detail: String(err).slice(0, 512) }) }],
            isError: true,
          };
        }
      }
    )
  );
}
