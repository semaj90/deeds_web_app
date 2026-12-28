import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { db, pool } from '$lib/server/db/client';
import { searchPublicStatuteChunksText } from '$lib/server/legal/statute-search-v1.js';
import { chatMessages, chatMetadata } from '$lib/server/db/schema';
import { cases } from '$lib/server/db/schema-postgres.js';
import { and, eq, desc, or, sql } from 'drizzle-orm';
import { ENV } from '$lib/server/env.server.js';
import {
  getChatModelKeepAlive,
} from '$lib/server/ollama.js';
import { loadCodebaseContext } from '$lib/server/features/rag/index.js';
import { buildSummaryCardPromptSection, retrieveSummaryCards } from '$lib/server/retrieval/summary-card-retrieval.js';

import { getGraphContext, getCaseGraphNeighborIds, buildGraphShouldFilter, applyGraphAuthorityScoring, getNeo4jMultiHopNeighbors, formatNeo4jContext, type GraphNeighbor } from '$lib/server/retrieval/graph-context.js';
import { graphExpandRetrieval } from '$lib/server/retrieval/graph-informed-retrieval.js';
import { buildVectorPayload } from '$lib/server/config/vector-config.js';
import { lookupCachedResponse, storeCachedResponse } from '$lib/server/ai/llm-cache.js';
import {
  getFragment,
  setFragment,
  getGlyphCacheMetrics,
  FragmentType,
} from '$lib/server/glyph-prompt-cache.js';
import { createHash } from 'crypto';
import { synthesisKey, getCaseVersion, TTL } from '$lib/server/cache-keys.js';
import { setCache, getFromMemoryCache } from '$lib/server/cache.js';
import { traceEmbedding, traceLLM } from '$lib/server/observability/langfuse.js';
import { evaluateResponse, generateCorrectionPrompt } from '$lib/server/ace/self-prompt.js';
import { fetchGlossaryMatches, fetchCachedACEChunks, persistACEChunks } from '$lib/server/ace/context-assembler.js';
import { routeQuery } from '$lib/server/ace/query-router.js';
import { recordEngramTransition } from '$lib/server/search/engram-bigram.js';
import { classifyQuerySection, getInterimInference } from '$lib/server/analysis/hmm-ace-analyzer.js';
import { orderByDependency, extractCitationRefs } from '$lib/server/retrieval/document-dag.js';
import type { DAGDocument } from '$lib/server/retrieval/document-dag.js';
import { extractLegalTags } from '$lib/server/rag/tag-extractor.js';
import { getCachedDAG, setCachedDAG } from '$lib/server/cache/dag-cache.js';
import { logInference } from '$lib/server/observability/inference-log.js';
import { logToolTrace } from '$lib/server/observability/tool-trace.js';
import { queryHash as computeQueryHash, recordSearchQuery } from '$lib/server/analytics/search-analytics.js';
import { authorityChainExpansion, type EmbedFn } from '$lib/server/retrieval/authority-chain.js';
import { chatDocumentAttachments } from '$lib/server/db/schema-postgres.js';
import { streamLLM as streamTrtLLM, healthCheck as trtHealthCheck } from '$lib/server/trt-llm.js';
import {
  streamLLM as streamTritonLLM,
  healthCheck as tritonHealthCheck,
} from '$lib/server/triton-llm.js';
import {
  acquireGpuLease,
  releaseGpuLease,
  getGpuLeaseStatus,
} from '$lib/server/inference/gpu-arbiter.js';
import { produceTokenChunk, trimTokenStream } from '$lib/server/redis-streams.js';
import { z } from 'zod';
import { shouldBackfill, triggerBackfillAsync } from '$lib/server/retrieval/auto-backfill.js';
import { determineACEPolicy } from '$lib/server/ace/policy.js';
import type { ACEContext, ACEPolicyDecision } from '$lib/server/ace/types.js';
import type { ContextualToolResult } from '$lib/server/ai/contextual-tools.js';
import { fastJsonParse } from '$lib/server/gpu/simdjson-bridge.js';
import { generateEmbedding } from '$lib/server/grpc/embedding-client.js';
import {
  getCachedStreamResponse,
  storeCachedStreamResponse,
  streamCachedResponse,
} from '$lib/server/ai/cached-stream.js';
import { getAuthorizedCase } from '$lib/server/case-access.js';
import {
  ChatSessionOwnerErrorV1,
  chatAttachmentSessionUuidV1,
  ensureChatSessionOwnerV1,
} from '$lib/server/chat/chat-session-owner-v1.js';

/** Returns true when a Postgres error is 42P01 (undefined_table). */
function isMissingRelationError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const cause = (err as any).cause;
  const code = cause?.code ?? (err as any).code;
  return code === '42P01';
}

/**
 * Fetch uploaded documents for chat session and retrieve chunks from Qdrant
 */
async function fetchChatDocumentContext(sessionId: string): Promise<string | null> {
  try {
    // chat ids are free-form strings but chat_session_id is a uuid column: look up by the
    // deterministic key. Callers must already have passed ensureChatSessionOwnerV1 for this id
    // (the POST handler does so before streaming); the uuid is a lookup key, not authorization.
    const attachments = await db
      .select()
      .from(chatDocumentAttachments)
      .where(eq(chatDocumentAttachments.chat_session_id, chatAttachmentSessionUuidV1(sessionId)))
      .limit(5);

    if (attachments.length === 0) {
      return null;
    }

    // Retrieve document chunks from Qdrant chat_documents collection
    const documentChunks = await Promise.all(
      attachments.map(async (attachment) => {
        if (!attachment.qdrant_id || attachment.embedding_status !== 'completed') {
          // Document not yet indexed or failed
          return {
            fileName: attachment.file_name,
            chunks: [],
            status: attachment.embedding_status,
          };
        }

        try {
          // Search Qdrant for chunks with this document's metadata
          const response = await fetch(
            `${ENV.QDRANT_URL}/collections/chat_documents/points/scroll`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                filter: {
                  must: [
                    {
                      key: 'documentId',
                      match: { value: attachment.document_id || attachment.qdrant_id },
                    },
                  ],
                },
                limit: 10,
                with_payload: true,
              }),
            }
          );

          if (!response.ok) {
            console.warn(`Failed to fetch chunks for ${attachment.file_name} from Qdrant`);
            return { fileName: attachment.file_name, chunks: [], status: 'error' };
          }

          // GPU-accelerated JSON parsing via simdjson (5× faster for Qdrant responses)
          const rawText = await response.text();
          const result = fastJsonParse<{ result?: { points?: any[] } | any[] }>(rawText);
          const resultData = result.result;
          const points = Array.isArray(resultData) ? resultData : resultData?.points || [];
          const chunks = points.map((hit: any) => hit.payload?.text || '').filter(Boolean);

          return {
            fileName: attachment.file_name,
            fileSize: attachment.file_size,
            chunks,
            status: 'success',
          };
        } catch (error) {
          console.warn(`Error fetching chunks for ${attachment.file_name}:`, error);
          return { fileName: attachment.file_name, chunks: [], status: 'error' };
        }
      })
    );

    // Build context string
    const contextParts: string[] = ['## Uploaded Documents (Chat Attachments)'];

    documentChunks.forEach((doc, i) => {
      if (doc.chunks.length > 0) {
        contextParts.push(
          `\n### Document ${i + 1}: ${doc.fileName} (${doc.chunks.length} relevant excerpts)`,
          ...doc.chunks.map((chunk, j) => `[Excerpt ${j + 1}] ${chunk}`)
        );
      } else if (doc.status === 'pending' || doc.status === 'processing') {
        contextParts.push(`\n### Document ${i + 1}: ${doc.fileName} (⏳ still processing...)`);
      }
    });

    if (contextParts.length > 1) {
      contextParts.push(
        '\n**Document Citation Rules:**',
        '- When referencing uploaded documents, cite as [Document N, Excerpt M]',
        '- Example: "According to [Document 1, Excerpt 2], the contract states..."',
        '- If a document is still processing, mention it to the user'
      );
      return contextParts.join('\n');
    }

    return null;
  } catch (error) {
    if (isMissingRelationError(error)) {
      console.warn('[fetchChatDocumentContext] chat_document_attachments not found — skipping document context');
    } else {
      console.error('Failed to fetch chat document context:', error);
    }
    return null;
  }
}

const sseChatSchema = z.object({
  message: z.string().min(1, 'Message is required').max(50000),
  model: z.string().max(100).optional(),
  conversationId: z.string().min(1, 'Missing conversationId').max(200),
  emotionPrompt: z.string().max(5000).optional(),
  emotionMood: z.string().max(100).optional(),
  attachmentSourceHash: z.string().max(64).optional(),
  caseId: z.string().uuid().optional(),
  currentRoute: z.string().max(500).optional(),
  enableTools: z.boolean().optional(),
});

const QDRANT_URL = ENV.QDRANT_URL;

// Embedding model used for both indexing and retrieval — must match
const EMBEDDING_MODEL = 'embeddinggemma:latest';

async function embedSemanticQuery(text: string): Promise<number[] | null> {
  try {
    const embedding = await traceEmbedding(text, EMBEDDING_MODEL, () =>
      generateEmbedding(text, { taskMode: 'unprompted_legacy' }),
      { expectedDimensions: 768 }
    );
    return embedding?.length === 768 && embedding.every(Number.isFinite) ? embedding : null;
  } catch {
    return null;
  }
}

// Token budget caps (chars, ~4 chars per token) — expanded for 128K+ context models
const CASE_CONTEXT_MAX_CHARS = 3200;
const RAG_CHUNK_MAX_CHARS = 1500;
const RAG_MAX_CHUNKS = 12;

// Qdrant uses cosine distance — score is already 0..1 similarity.
// For cosine with embeddinggemma, useful hits typically score > 0.30.
const RAG_SCORE_THRESHOLD = 0.3;

// Conversation memory: load last N messages for multi-turn context
const CONVERSATION_HISTORY_LIMIT = 20;
const PRELUDE_RAG_TIMEOUT_MS = 6000;
const CACHE_LOOKUP_TIMEOUT_MS = 2000;

// Corrective RAG: if top retrieval score is below this, reformulate query and retry
const CORRECTIVE_RAG_THRESHOLD = 0.5;

// ACE self-eval adds a second Ollama pass and 10s timeout noise on interactive chat.
// Keep it opt-in here; other non-interactive routes can still use self-eval directly.
const ACE_SELF_EVAL_ENABLED = (process.env?.ACE_CHAT_SELF_EVAL_ENABLED ?? 'false') === 'true';

// Strict caseId format: "case-" followed by a UUID
const CASE_ID_PATTERN = /^case-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/**
 * Map a URL pathname to a human-readable page description for LLM context.
 */
function describeRoute(pathname: string): string {
  const routes: Record<string, string> = {
    '/dashboard': 'the Dashboard (case overview, statistics, recent activity)',
    '/active-cases': 'Active Cases list',
    '/citations': 'Citations library (legal citations, statutes, case law references)',
    '/evidence': 'Evidence management hub',
    '/evidence/analyze': 'Evidence Analysis page (AI-powered forensic analysis)',
    '/evidence/manage': 'Evidence management (upload, organize, tag)',
    '/evidence/upload': 'Evidence upload page',
    '/evidence-library': 'Evidence Library (search and browse all evidence)',
    '/reports': 'Reports list (generated case reports)',
    '/reports/new': 'New Report creation',
    '/recommendations': 'AI Recommendations (suggested actions, related cases)',
    '/global-search': 'Global Search (cross-domain search across cases, evidence, statutes)',
    '/legal-corpus': 'Legal Corpus (statute database, legal reference library)',
    '/persons-of-interest': 'Persons of Interest (POI profiles, suspect tracking)',
    '/terminal': 'Terminal (developer console, AI chat, system commands)',
    '/command-center': 'Command Center (system overview, infrastructure status)',
    '/analysis-center': 'Analysis Center (deep analytics, case patterns)',
    '/system-configuration': 'System Configuration (settings, theme, AI engine config)',
    '/demos': 'Demo pages (feature showcases)',
    '/admin/ai-dashboard': 'Admin AI Dashboard (model status, inference metrics)',
    '/admin/error-brain': 'Error Brain (error tracking, pattern detection)',
    '/admin/phase89': 'Phase 89 Admin (cluster management)',
    '/admin/all-routes': 'All Routes admin (route health monitoring)',
    '/admin/component-analysis': 'Component Analysis (codebase component audit)',
    '/admin/dev-tools': 'Developer Tools',
  };

  // Exact match
  if (routes[pathname]) return routes[pathname];

  // Pattern matches for dynamic routes
  if (/^\/cases\/[^/]+\/evidence/.test(pathname))
    return 'Case Evidence tab (evidence for a specific case)';
  if (/^\/cases\/[^/]+\/notes/.test(pathname))
    return 'Case Notes tab (notes and annotations for a case)';
  if (/^\/cases\/[^/]+\/persons/.test(pathname))
    return 'Case Persons tab (people linked to this case)';
  if (/^\/cases\/[^/]+\/reports/.test(pathname)) return 'Case Reports tab (reports for this case)';
  if (/^\/cases\/[^/]+\/chat/.test(pathname)) return 'Case Chat tab (AI chat scoped to this case)';
  if (/^\/cases\/[^/]+\/ai/.test(pathname)) return 'Case AI tab (AI analysis for this case)';
  if (/^\/cases\/[^/]+\/canvas/.test(pathname)) return 'Case Canvas (visual investigation board)';
  if (/^\/cases\/[^/]+\/board/.test(pathname)) return 'Case Board (kanban task board)';
  if (/^\/cases\/[^/]+/.test(pathname)) return 'Case Detail page (specific case overview)';
  if (/^\/cases/.test(pathname)) return 'Cases list (all cases)';
  if (/^\/persons-of-interest\/create/.test(pathname)) return 'Create new Person of Interest';
  if (/^\/persons-of-interest\/[^/]+/.test(pathname)) return 'Person of Interest detail page';
  if (/^\/legal-corpus\/[^/]+/.test(pathname)) return 'Legal Corpus document detail';
  if (/^\/demos\//.test(pathname)) return `Demo page (${pathname.split('/').pop()})`;
  if (/^\/admin\//.test(pathname)) return `Admin page (${pathname.split('/').pop()})`;

  return `page at ${pathname}`;
}

interface ContextDoc {
  content: string;
  similarity: number;
  documentId: string;
  sourceId?: string;
  model?: string;
}

function resolveContextSourceId(
  payload: Record<string, unknown> | undefined,
  fallbackId: string
): string {
  const candidate =
    payload?.document_id ?? payload?.evidence_id ?? payload?.source_id ?? payload?.file_path;
  return typeof candidate === 'string' && candidate.length > 0 ? candidate : fallbackId;
}

interface ConfidenceFactors {
  caseContext: boolean;
  ragHits: number;
  topScore: number | null;
  embeddingModel: string;
  codebaseHits: number;
  kagNeighbors: number;
}

function extractResponseCitations(
  response: string,
  contextDocs: ContextDoc[]
): Array<{
  sourceNum: number;
  documentId: string;
  similarity: number;
}> {
  const extractedCitations: Array<{
    sourceNum: number;
    documentId: string;
    similarity: number;
  }> = [];
  const sourceRefs = response.match(/\[Source\s+(\d+)[^\]]*\]/g) ?? [];

  for (const ref of sourceRefs) {
    const match = ref.match(/\[Source\s+(\d+)/);
    if (!match) continue;

    const sourceNum = parseInt(match[1]) - 1;
    if (sourceNum < 0 || sourceNum >= contextDocs.length) continue;

    const doc = contextDocs[sourceNum];
    if (!extractedCitations.some((citation) => citation.documentId === doc.documentId)) {
      extractedCitations.push({
        sourceNum: sourceNum + 1,
        documentId: doc.documentId,
        similarity: doc.similarity,
      });
    }
  }

  return extractedCitations;
}

/**
 * Load case context from PostgreSQL for injection into AI prompts.
 * Fetches case details, recent evidence, and linked citations.
 * Respects CASE_CONTEXT_MAX_CHARS budget.
 */
async function loadCaseContext(caseId: string): Promise<string | null> {
  try {
    const { cases } = await import('$lib/server/db/schema');

    const caseRows = await db.select().from(cases).where(eq(cases.id, caseId)).limit(1);

    if (!caseRows.length) return null;

    const c = caseRows[0];
    let context = `## Active Case Context\n`;
    context += `- **Title**: ${c.title}\n`;
    if (c.caseNumber) context += `- **Case #**: ${c.caseNumber}\n`;
    if (c.jurisdiction) context += `- **Jurisdiction**: ${c.jurisdiction}\n`;
    if (c.court) context += `- **Court**: ${c.court}\n`;
    if (c.status) context += `- **Status**: ${c.status}\n`;
    if (c.description) context += `- **Description**: ${c.description}\n`;

    try {
      const glossaryResult = await db.execute(
        sql`SELECT citation_text, notes
            FROM case_library_links
            WHERE case_id = ${caseId} AND category = 'glossary_concept'
            ORDER BY created_at DESC
            LIMIT 5`
      );
      const glossaryRows = glossaryResult.rows || [];

      if (glossaryRows.length > 0) {
        context += `\n## Saved Legal Concepts (${glossaryRows.length} items)\n`;
        for (const row of glossaryRows as Record<string, unknown>[]) {
          const term = String(row.citation_text ?? '').trim();
          const definition = String(row.notes ?? '').trim();
          if (!term) continue;
          context += `- ${term}${definition ? `: ${definition.slice(0, 160)}` : ''}\n`;
        }
      }
    } catch (e) {
      console.warn('[Case Context] Glossary query failed:', e instanceof Error ? e.message : e);
    }

    // Load recent evidence with metadata (type, forensic flags, entities)
    try {
      const evidenceResult = await db.execute(
        sql`SELECT title, evidence_type, file_type, file_size, metadata
					FROM evidence WHERE case_id = ${caseId}
					ORDER BY created_at DESC LIMIT 15`
      );
      const evidenceRows = evidenceResult.rows || [];

      if (evidenceRows.length > 0) {
        context += `\n## Evidence on File (${evidenceRows.length} items)\n`;
        for (const e of evidenceRows as Record<string, any>[]) {
          const type = (e.evidence_type || 'unknown').toUpperCase();
          const meta = (typeof e.metadata === 'string' ? JSON.parse(e.metadata) : e.metadata) || {};
          const entityCount =
            meta.entityCount ?? (Array.isArray(meta.entities) ? meta.entities.length : 0);
          const flags = Array.isArray(meta.forensicFlags) ? meta.forensicFlags : [];
          const highFlags = flags.filter((f: Record<string, unknown>) => f.severity === 'high');
          const forensicLabel = highFlags.length
            ? `Forensic: HIGH (${highFlags.length})`
            : flags.length
              ? `Forensic: ${flags.length} flags`
              : 'No forensic flags';
          const summary = meta.summary ? String(meta.summary).slice(0, 80) : '';
          context += `- [${type}] "${e.title || 'Untitled'}" (${e.file_type || 'unknown'}) | Entities: ${entityCount} | ${forensicLabel}${summary ? '\n  ' + summary : ''}\n`;
        }
      }
    } catch (e) {
      console.warn('[Case Context] Evidence query failed:', e instanceof Error ? e.message : e);
    }

    // Load linked citations
    try {
      const { savedCitations } = await import('$lib/server/db/schema');
      const citationRows = await db
        .select()
        .from(savedCitations)
        .where(eq(savedCitations.caseId, caseId))
        .limit(15);

      if (citationRows.length > 0) {
        context += `\n## Citations (${citationRows.length} items)\n`;
        for (const cit of citationRows) {
          context += `- ${cit.statuteCode}: ${cit.statuteTitle ?? ''}\n`;
        }
      }
    } catch (e) {
      console.warn('[Case Context] Citations query failed:', e instanceof Error ? e.message : e);
    }

    // Enforce token budget
    if (context.length > CASE_CONTEXT_MAX_CHARS) {
      context = context.slice(0, CASE_CONTEXT_MAX_CHARS) + '\n...(truncated)';
    }

    return context;
  } catch (error) {
    console.warn('[Case Context] Failed to load:', error);
    return null;
  }
}

async function loadGlossaryPayload(query: string): Promise<{
  text: string | null;
  matches: Awaited<ReturnType<typeof fetchGlossaryMatches>>;
}> {
  const matches = await fetchGlossaryMatches(query);
  if (!matches || matches.length === 0) {
    return { text: null, matches: null };
  }

  const lines = matches.slice(0, 4).map((entry) => {
    const meta = [entry.category, entry.jurisdiction, entry.citation].filter(Boolean).join(' | ');
    const suffix = meta ? ` (${meta})` : '';
    return `- ${entry.term}: ${entry.definition}${suffix}`;
  });

  return {
    text: `## Legal Definitions\n${lines.join('\n')}`,
    matches,
  };
}

function serializeGlossaryMatches(matches: Awaited<ReturnType<typeof fetchGlossaryMatches>>) {
  return (
    matches?.map((entry) => ({
      id: entry.id,
      term: entry.term,
      definition: entry.definition,
      source: entry.source,
      citation: entry.citation,
      confidence: entry.confidence,
      jurisdiction: entry.jurisdiction,
      sourceNodeId: entry.sourceNodeId,
    })) ?? []
  );
}

// All legal RAG collections to search (768-dim Cosine, embeddinggemma)
// Tiered retrieval: KB corpus (stable, heavily cacheable) vs Case evidence (case-scoped)
const KB_COLLECTIONS = [
  'case_chunks', // court opinions, rulings, case law (1 point)
  'court_opinions', // full court opinion embeddings (7,825 points)
  'legal_canon_chunks', // constitutions, statutes, regulations (59 points, named vec 'content')
  'legal_documents', // ACE ingest, knowledge docs, summaries (6,088 points, named vec 'content')
] as const;
const CASE_COLLECTIONS = [
  'evidence_vectors', // uploaded evidence: PDFs, images, documents
] as const;
const RAG_COLLECTIONS = [...KB_COLLECTIONS, ...CASE_COLLECTIONS] as const;

/**
 * Scope for the shared `legal_documents` collection, which mixes public knowledge documents with
 * case-tagged uploads. Qdrant `is_empty` also matches a missing key. A case chat sees public documents
 * plus its own case; a non-case chat sees public documents only. These points carry no `user_id`, so
 * ownership cannot be filtered by user here: the caller must already have authorized `caseUuid`.
 */
function legalDocumentsScopeFilter(caseUuid?: string): Record<string, unknown> {
  return caseUuid
    ? { should: [{ is_empty: { key: 'case_id' } }, { key: 'case_id', match: { value: caseUuid } }] }
    : { must: [{ is_empty: { key: 'case_id' } }] };
}

/**
 * Search a single Qdrant collection. Returns raw hits or empty array on failure.
 */
// buildVectorPayload imported from $lib/server/config/vector-config.js (single source of truth)

async function searchCollection(
  collection: string,
  vector: number[],
  limit: number,
  filter?: Record<string, unknown>
): Promise<Array<Record<string, unknown>>> {
  const searchStart = performance.now();
  try {
    const vectorPayload = buildVectorPayload(collection, vector);
    const safeJsonPost = (await import('$lib/server/utils/safe-json-post.js'))
      .default as unknown as <T>(
      url: string,
      payload: unknown,
      opts?: { timeoutMs?: number; maxResponseBytes?: number; fallback?: T }
    ) => Promise<T | undefined>;

    const data = await safeJsonPost<{ result?: { points?: any[] } }>(
      `${QDRANT_URL}/collections/${collection}/points/query`,
      {
        query: Array.isArray(vectorPayload) ? vectorPayload : vectorPayload.vector,
        ...(Array.isArray(vectorPayload) ? {} : { using: vectorPayload.name }),
        limit,
        with_payload: true,
        score_threshold: RAG_SCORE_THRESHOLD,
        ...(filter ? { filter } : {}),
      },
      { timeoutMs: 5_000, maxResponseBytes: 1_000_000 }
    );
    if (!data || !data.result) {
      logInference({
        type: 'vector_search',
        collection,
        backend: 'qdrant',
        latencyMs: Math.round(performance.now() - searchStart),
        cacheHit: false,
        resultCount: 0,
        error: `no-data`,
      });
      return [];
    }
    const results = (data.result?.points ?? []).map((r: Record<string, unknown>) => ({
      ...r,
      _collection: collection,
    }));
    logInference({
      type: 'vector_search',
      collection,
      backend: 'qdrant',
      latencyMs: Math.round(performance.now() - searchStart),
      cacheHit: false,
      resultCount: results.length,
    });
    return results;
  } catch {
    logInference({
      type: 'vector_search',
      collection,
      backend: 'qdrant',
      latencyMs: Math.round(performance.now() - searchStart),
      cacheHit: false,
      resultCount: 0,
      error: 'timeout',
    });
    return [];
  }
}

const STATUTE_KEYWORD_MAX_SECTIONS = 6;

/** Keyword hits from the Postgres statute corpus, labeled with their citation. Returns [] on failure. */
async function retrieveStatuteKeywordContext(query: string): Promise<ContextDoc[]> {
  try {
    const hits = await searchPublicStatuteChunksText(pool, query, STATUTE_KEYWORD_MAX_SECTIONS);
    return hits.map((hit) => {
      const label = hit.citationLabel ?? hit.heading ?? hit.documentTitle ?? hit.chunkId;
      const body = hit.snippet.startsWith(label) ? hit.snippet : `${label}\n${hit.snippet}`;
      return {
        content: body.length > RAG_CHUNK_MAX_CHARS ? body.slice(0, RAG_CHUNK_MAX_CHARS) + '...' : body,
        similarity: hit.score, // ts_rank_cd scaled to 0..1, not a cosine
        documentId: `legal_chunks:${hit.chunkId}`,
        sourceId: label,
        model: undefined,
      };
    });
  } catch (err) {
    console.warn('[RAG] Statute keyword search skipped:', err);
    return [];
  }
}

/**
 * Retrieve relevant context documents using Qdrant vector search.
 * Embeds the query via Ollama, searches all legal collections in parallel,
 * merges results by score, validates embedding consistency.
 * Returns empty array if embedding or search fails (chat continues without RAG).
 */
async function retrieveContext(
  query: string,
  limit = RAG_MAX_CHUNKS,
  graphFilter?: Record<string, unknown>,
  caseUuid?: string
): Promise<ContextDoc[]> {
  try {
    const [vector, statuteDocs] = await Promise.all([
      embedSemanticQuery(query),
      retrieveStatuteKeywordContext(query),
    ]);
    // Without a query vector (legacy embedding retired) the statute keyword lane is the only source.
    if (!vector) return statuteDocs.slice(0, limit);
    const embeddingDims = vector.length;
    const embeddingModel = EMBEDDING_MODEL;

    // 2. Search tiered: KB corpus (no graph filter) + Case evidence (graph-filtered)
    const [kbHits, caseHits] = await Promise.all([
      Promise.all(
        KB_COLLECTIONS.map((col) =>
          searchCollection(
            col,
            vector,
            limit,
            col === 'legal_documents' ? legalDocumentsScopeFilter(caseUuid) : undefined
          )
        )
      ),
      Promise.all(CASE_COLLECTIONS.map((col) => searchCollection(col, vector, limit, graphFilter))),
    ]);
    const merged = [...kbHits.flat(), ...caseHits.flat()];

    // 3. Sort by score descending, take top `limit`
    merged.sort((a, b) => Number(b.score ?? 0) - Number(a.score ?? 0));
    const topResults = merged.slice(0, limit);

    if (topResults.length > 0) {
      const summary = topResults
        .map((r) => `${r._collection}:${Number(r.score ?? 0).toFixed(3)}`)
        .join(', ');
      console.log(
        `[RAG] ${merged.length} total hits across ${RAG_COLLECTIONS.length} collections → top ${topResults.length}: [${summary}]`
      );
    }

    // 4. Map to ContextDoc with validation
    const vectorDocs = topResults
      .map((r) => {
        const payload = r.payload as Record<string, unknown> | undefined;

        const pointModel = payload?.embedding_model as string | undefined;
        const pointDims = payload?.embedding_dims as number | undefined;
        if (pointModel && pointModel !== embeddingModel) return null;
        if (pointDims && pointDims !== embeddingDims) return null;

        const rawContent = String(
          payload?.text ??
            payload?.content_preview ??
            payload?.full_text ??
            payload?.content ??
            payload?.title ??
            ''
        );
        const content =
          rawContent.length > RAG_CHUNK_MAX_CHARS
            ? rawContent.slice(0, RAG_CHUNK_MAX_CHARS) + '...'
            : rawContent;

        return {
          content,
          similarity: Number(r.score ?? 0),
          documentId: `${r._collection}:${r.id}`,
          sourceId: resolveContextSourceId(payload, `${r._collection}:${String(r.id ?? '')}`),
          model: pointModel,
        };
      })
      .filter((r: ContextDoc | null): r is ContextDoc => r !== null && r.content.length > 0);

    // Cosine and keyword scores are not comparable, so keyword hits keep their own slots.
    return [...vectorDocs.slice(0, Math.max(0, limit - statuteDocs.length)), ...statuteDocs.slice(0, limit)];
  } catch (err) {
    console.warn('[RAG] Context retrieval skipped:', err);
    return [];
  }
}

async function retrieveContextWithBudget(
  query: string,
  limit = RAG_MAX_CHUNKS,
  timeoutMs = PRELUDE_RAG_TIMEOUT_MS,
  graphFilter?: Record<string, unknown>,
  caseUuid?: string
): Promise<ContextDoc[]> {
  try {
    return await Promise.race([
      retrieveContext(query, limit, graphFilter, caseUuid),
      new Promise<ContextDoc[]>((resolve) => setTimeout(() => resolve([]), timeoutMs)),
    ]);
  } catch {
    return [];
  }
}

async function retrieveAttachmentContext(
  query: string,
  attachmentSourceHash: string,
  caseUuid?: string,
  limit = RAG_MAX_CHUNKS
): Promise<ContextDoc[]> {
  try {
    const vector = await embedSemanticQuery(query);
    if (!vector) return [];

    const shouldFilterCase = typeof caseUuid === 'string' && caseUuid.length > 0;
    const filter = {
      must: [
        { key: 'source_hash', match: { value: attachmentSourceHash } },
        // A hash alone is content-addressed across users: a case chat is limited to its own case and a
        // non-case chat to documents that carry no case.
        shouldFilterCase
          ? { key: 'case_id', match: { value: caseUuid } }
          : { is_empty: { key: 'case_id' } },
      ],
    };

    const hits = await searchCollection('legal_documents', vector, limit, filter);
    hits.sort((a, b) => Number(b.score ?? 0) - Number(a.score ?? 0));

    return hits
      .map((r) => {
        const payload = r.payload as Record<string, unknown> | undefined;
        const rawContent = String(
          payload?.full_text ?? payload?.content_preview ?? payload?.content ?? payload?.title ?? ''
        );
        const content =
          rawContent.length > RAG_CHUNK_MAX_CHARS
            ? rawContent.slice(0, RAG_CHUNK_MAX_CHARS) + '...'
            : rawContent;

        return {
          content,
          similarity: Number(r.score ?? 0),
          documentId: `legal_documents:${r.id}`,
          sourceId: resolveContextSourceId(payload, `legal_documents:${String(r.id ?? '')}`),
          model: payload?.embedding_model as string | undefined,
        };
      })
      .filter((r: ContextDoc | null): r is ContextDoc => r !== null && r.content.length > 0);
  } catch (err) {
    console.warn('[RAG] Attachment-scoped retrieval skipped:', err);
    return [];
  }
}

async function retrieveAttachmentContextWithBudget(
  query: string,
  attachmentSourceHash: string,
  caseUuid?: string,
  limit = RAG_MAX_CHUNKS,
  timeoutMs = PRELUDE_RAG_TIMEOUT_MS
): Promise<ContextDoc[]> {
  try {
    return await Promise.race([
      retrieveAttachmentContext(query, attachmentSourceHash, caseUuid, limit),
      new Promise<ContextDoc[]>((resolve) => setTimeout(() => resolve([]), timeoutMs)),
    ]);
  } catch {
    return [];
  }
}

async function lookupCachedResponseWithBudget(params: {
  query: string;
  context: string;
  model?: string;
  timeoutMs?: number;
}) {
  const { timeoutMs = CACHE_LOOKUP_TIMEOUT_MS, ...lookupParams } = params;
  try {
    return await Promise.race([
      lookupCachedResponse(lookupParams),
      new Promise<Awaited<ReturnType<typeof lookupCachedResponse>>>((resolve) =>
        setTimeout(() => resolve({ hit: false }), timeoutMs)
      ),
    ]);
  } catch {
    return { hit: false };
  }
}

/**
 * Corrective RAG: if retrieval quality is low, ask the LLM to reformulate the query
 * and perform a second retrieval pass. Returns improved context docs or original.
 */
async function correctiveRetrieval(
  originalQuery: string,
  originalDocs: ContextDoc[],
  caseUuid?: string
): Promise<{ docs: ContextDoc[]; reformulated: boolean; newQuery?: string }> {
  if (originalDocs.length === 0) {
    return { docs: originalDocs, reformulated: false };
  }

  const topScore = originalDocs.length > 0 ? Math.max(...originalDocs.map((d) => d.similarity)) : 0;

  // If top score is acceptable, keep original results
  if (topScore >= CORRECTIVE_RAG_THRESHOLD) {
    return { docs: originalDocs, reformulated: false };
  }

  // Low-quality retrieval — ask LLM to reformulate the query
  try {
    const { LLAMA_SERVER_BASE_URL, LOCAL_VLM_MODEL } = await import(
      '$lib/server/ai/local-llama-provider.js'
    );
    const reformulateRes = await fetch(`${LLAMA_SERVER_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: LOCAL_VLM_MODEL,
        messages: [
          {
            role: 'user',
            content: `Rephrase this legal search query to improve retrieval results. Return ONLY the rephrased query, no explanation.\n\nOriginal query: "${originalQuery}"`,
          },
        ],
        stream: false,
        temperature: 0.3,
        max_tokens: 100,
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!reformulateRes.ok) return { docs: originalDocs, reformulated: false };

    // GPU-accelerated JSON parsing via simdjson (5× faster for LLM responses)
    const reformulateRawText = await reformulateRes.text();
    const reformulateData = fastJsonParse<{
      choices?: Array<{ message?: { content?: string } }>;
      response?: string;
    }>(reformulateRawText);
    const newQuery = String(
      reformulateData.choices?.[0]?.message?.content ?? reformulateData.response ?? ''
    )
      .trim()
      .replace(/^["']|["']$/g, '');
    if (!newQuery || newQuery.length < 5) return { docs: originalDocs, reformulated: false };

    console.log(
      `[Corrective RAG] Reformulated: "${originalQuery.slice(0, 60)}" → "${newQuery.slice(0, 60)}" (top score was ${topScore.toFixed(3)})`
    );

    // Second retrieval pass with reformulated query
    const newDocs = await retrieveContext(newQuery, undefined, undefined, caseUuid);
    const newTopScore = newDocs.length > 0 ? Math.max(...newDocs.map((d) => d.similarity)) : 0;

    // Use reformulated results only if they're better
    if (newTopScore > topScore) {
      return { docs: newDocs, reformulated: true, newQuery };
    }

    // Merge both result sets, deduplicate, take top K
    const allDocs = [...originalDocs, ...newDocs];
    const seen = new Set<string>();
    const merged = allDocs.filter((d) => {
      if (seen.has(d.documentId)) return false;
      seen.add(d.documentId);
      return true;
    });
    merged.sort((a, b) => b.similarity - a.similarity);

    return { docs: merged.slice(0, RAG_MAX_CHUNKS), reformulated: true, newQuery };
  } catch (err) {
    console.warn('[Corrective RAG] Reformulation failed, using original results:', err);
    return { docs: originalDocs, reformulated: false };
  }
}

/**
 * DAG-order RAG context docs by citation dependency.
 * Cited sources appear before citing sources for better context flow.
 * Checks CouchDB cache first; stores result on miss.
 */
async function dagOrderContext(docs: ContextDoc[], caseId?: string): Promise<ContextDoc[]> {
  if (docs.length <= 1) return docs;

  const docIds = docs.map((d) => d.documentId);
  const dagStart = performance.now();

  // Check CouchDB DAG cache
  const cached = await getCachedDAG(docIds).catch(() => null);
  if (cached) {
    const docMap = new Map(docs.map((d) => [d.documentId, d]));
    const reordered = cached.orderedIds
      .map((id) => docMap.get(id))
      .filter((d): d is ContextDoc => d !== undefined);
    // Append any docs not in cache (new since cache was stored)
    for (const doc of docs) {
      if (!cached.orderedIds.includes(doc.documentId)) reordered.push(doc);
    }
    logInference({
      type: 'dag_ordering',
      backend: 'couchdb',
      latencyMs: Math.round(performance.now() - dagStart),
      cacheHit: true,
      resultCount: reordered.length,
    });
    return reordered;
  }

  const knownIds = new Set(docIds);

  // Build DAG documents with cross-references
  const dagDocs: DAGDocument[] = docs.map((d) => ({
    id: d.documentId,
    title: d.documentId,
    score: d.similarity,
    citations: extractCitationRefs(d.content, knownIds),
    content: d.content,
  }));

  const { ordered, cycles, edgesDropped } = orderByDependency(dagDocs);
  if (cycles.length > 0) {
    console.log(`[DAG] Reordered ${docs.length} RAG chunks, broke ${cycles.length} cycle(s)`);
  }

  // Map back to ContextDocs preserving DAG order
  const docMap = new Map(docs.map((d) => [d.documentId, d]));
  const result = ordered
    .map((dagDoc) => docMap.get(dagDoc.id))
    .filter((d): d is ContextDoc => d !== undefined);

  // Cache the ordering in CouchDB (fire-and-forget)
  setCachedDAG(
    docIds,
    ordered.map((d) => d.id),
    cycles,
    edgesDropped,
    caseId
  ).catch(() => {});

  logInference({
    type: 'dag_ordering',
    latencyMs: Math.round(performance.now() - dagStart),
    cacheHit: false,
    resultCount: result.length,
  });

  return result;
}

/**
 * Boost RAG results by graph connectivity.
 * Documents whose IDs appear in KAG graph neighbors get a score boost,
 * moving graph signals from prompt-only into retrieval ranking.
 */
function graphBoostRerank(
  docs: ContextDoc[],
  neighbors: Array<{ nodeId: string; title: string }>,
  boostFactor = 0.15
): ContextDoc[] {
  if (!neighbors.length || !docs.length) return docs;

  const neighborIds = new Set(neighbors.map((n) => n.nodeId));
  const neighborTitles = new Set(neighbors.map((n) => n.title.toLowerCase()));

  const boosted = docs.map((d) => {
    const docIdentity = d.sourceId ?? d.documentId;
    const docIdSuffix = docIdentity.split(':').pop() ?? '';
    const isGraphConnected = neighborIds.has(docIdSuffix) || neighborIds.has(docIdentity);

    // Also check if any neighbor title appears in the document content (fuzzy match)
    const contentLower = d.content.slice(0, 200).toLowerCase();
    const titleMatch =
      !isGraphConnected &&
      [...neighborTitles].some((t) => t.length > 3 && contentLower.includes(t));

    return {
      ...d,
      similarity:
        isGraphConnected || titleMatch ? Math.min(d.similarity + boostFactor, 1.0) : d.similarity,
    };
  });

  boosted.sort((a, b) => b.similarity - a.similarity);
  return boosted;
}

export const POST: RequestHandler = async ({ request, locals }) => {
  const actorId = Number(locals.user?.id);
  if (!Number.isSafeInteger(actorId) || actorId <= 0) return json({ error: 'Unauthorized' }, { status: 401 });
  // GPU-accelerated JSON parsing via simdjson (5× faster for SSE request bodies)
  const rawText = await request.text();
  const raw = fastJsonParse<Record<string, unknown>>(rawText);
  const parsed = sseChatSchema.safeParse(raw);
  if (!parsed.success) {
    return new Response(parsed.error.issues[0]?.message ?? 'Invalid input', { status: 400 });
  }
  const {
    message,
    model,
    conversationId,
    emotionPrompt,
    emotionMood,
    attachmentSourceHash,
    caseId: requestedCaseId,
    currentRoute,
    enableTools,
  } = parsed.data;

  // Extract case UUID from conversationId (format: "case-{uuid}")
  const conversationCaseMatch = conversationId.match(CASE_ID_PATTERN);
  if (requestedCaseId && conversationCaseMatch && requestedCaseId !== conversationCaseMatch[1]) {
    return json({ error: 'Case context does not match conversation' }, { status: 400 });
  }
  const caseUuidForDb = requestedCaseId ?? conversationCaseMatch?.[1];
  if (caseUuidForDb) {
    const [authorizedCase] = await db
      .select({ id: cases.id })
      .from(cases)
      .where(
        and(
          eq(cases.id, caseUuidForDb),
          or(eq(cases.userId, actorId), eq(cases.assignedAttorney, actorId))
        )
      )
      .limit(1);
    if (!authorizedCase) return json({ error: 'Case not found' }, { status: 404 });
  }
  const caseMatch = caseUuidForDb ? { 1: caseUuidForDb } : null;

  try {
    await ensureChatSessionOwnerV1(
      { chatId: conversationId, userId: actorId, caseId: caseUuidForDb ?? null },
      {
        findSession: async (chatId) => {
          const [session] = await db
            .select({ userId: chatMetadata.userId, caseId: chatMetadata.caseId })
            .from(chatMetadata)
            .where(eq(chatMetadata.chatId, chatId))
            .limit(1);
          return session ?? null;
        },
        hasMessages: async (chatId) => {
          const [messageRow] = await db
            .select({ id: chatMessages.id })
            .from(chatMessages)
            .where(eq(chatMessages.chatId, chatId))
            .limit(1);
          return Boolean(messageRow);
        },
        createIfAbsent: async ({ chatId, userId, caseId }) => {
          await db.insert(chatMetadata).values({ chatId, userId, caseId }).onConflictDoNothing();
        },
        canAccessCase: async (caseId, userId) => Boolean(await getAuthorizedCase(caseId, userId)),
      }
    );
  } catch (error) {
    if (error instanceof ChatSessionOwnerErrorV1) {
      const status = error.code === 'CHAT_SESSION_LEGACY_OWNER_UNKNOWN' ? 409 : 404;
      return json({ error: status === 409 ? 'Legacy chat requires account recovery' : 'Conversation not found' }, { status });
    }
    console.error('[SSE Chat] Could not verify conversation ownership:', error);
    return json({ error: 'Conversation authorization unavailable' }, { status: 503 });
  }

  // Fire-and-forget: record into hot-query analytics ring buffer (feeds search-patterns API)
  recordSearchQuery({ query: message, pipeline: 'ace', cacheHit: false, userId: locals.user.id });

  const userMessageId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  // Save user message to chatMessages table
  try {
    await db.insert(chatMessages).values({
      id: userMessageId,
      chatId: conversationId,
      userId: actorId,
      role: 'user',
      content: message,
      ...(caseUuidForDb ? { caseId: caseUuidForDb } : {}),
    });
  } catch (e) {
    console.error('Failed to save user message', e);
  }

  // Publish user message to chat.context queue for embedding indexing (non-blocking)
  import('$lib/server/queue/dispatch-inline.js')
    .then(({ dispatchOrExecuteInline }) => {
      dispatchOrExecuteInline('chat.context', {
        sessionId: conversationId,
        message,
        role: 'user',
        metadata: { emotionMood: emotionMood ?? undefined },
      });
    })
    .catch(() => {
      /* dispatch unavailable — non-critical */
    });

  // Load conversation history for multi-turn context
  let conversationHistory: Array<{ role: string; content: string }> = [];
  try {
    const historyRows = await db
      .select({ role: chatMessages.role, content: chatMessages.content })
      .from(chatMessages)
      .where(eq(chatMessages.chatId, conversationId))
      .orderBy(desc(chatMessages.timestamp))
      .limit(CONVERSATION_HISTORY_LIMIT + 1); // +1 because we just inserted the current message

    // Reverse to chronological order, exclude the current message (already sent separately)
    conversationHistory = historyRows
      .reverse()
      .slice(0, -1) // remove last entry (current user message, added above)
      .map((r) => ({ role: r.role, content: r.content }));
  } catch (e) {
    console.warn(
      '[Chat] History load failed — continuing without history:',
      e instanceof Error ? e.message : e
    );
  }

  const abortSignal = request.signal;

  const shared = { cleanup: () => {} };
  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      const id = crypto.randomUUID();
      let closed = false;

      const send = (data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
        } catch {
          closed = true;
        }
      };

      // Heartbeat every 25s to prevent proxy timeout
      const heartbeat = setInterval(() => {
        if (closed) {
          clearInterval(heartbeat);
          return;
        }
        try {
          controller.enqueue(encoder.encode(`: heartbeat\n\n`));
        } catch {
          closed = true;
          clearInterval(heartbeat);
        }
      }, 25_000);

      // Clean up on client disconnect
      shared.cleanup = () => {
        closed = true;
        clearInterval(heartbeat);
      };
      abortSignal.addEventListener('abort', shared.cleanup, { once: true });

      // Set SSE reconnection interval (3s) for auto-reconnect on disconnect
      controller.enqueue(encoder.encode('retry: 3000\n\n'));

      send({ id, role: 'assistant', content: '', status: 'thinking' });

      // ── HMM section classification (sub-millisecond, no glyphs needed) ──
      // First substantive event after `thinking` — lets the client pre-bias
      // its UI (highlight matching glyph atlas section) while ACE assembles.
      // Confidence > 0.3 is the same threshold used in queryTags.
      try {
        const querySection = classifyQuerySection(message);
        if (querySection.confidence > 0.3) {
          send({
            id,
            type:       'section-bias',
            section:    querySection.section,
            confidence: querySection.confidence,
          });
        }
      } catch { /* non-fatal */ }

      // ── HMM interim inference: glyph-prompt-cache (L0.5) draft answer ──
      // Best-effort early SSE event using whatever glyphs are warm in the
      // L0.5 cache. Returns in <10ms when populated; skipped silently when
      // the cache is cold. Final answer arrives later via the normal stream.
      try {
        const cachedGlyphs = (globalThis as { __aceWarmGlyphs?: Array<unknown> }).__aceWarmGlyphs ?? [];
        if (cachedGlyphs.length > 0) {
          const interim = await getInterimInference(message, cachedGlyphs as never, { userId: locals.user?.id });
          if (interim?.context && interim.cacheSource !== 'empty') {
            send({
              id,
              type:         'interim-inference',
              context:      interim.context,
              sectionBias:  interim.sectionBias,
              cacheSource:  interim.cacheSource,
              flowScore:    interim.flowScore,
              hmmLatencyMs: interim.hmmLatencyMs,
            });
          }
        }
      } catch { /* non-fatal */ }

      // L0.5 Glyph Cache: emit diagnostic metrics
      const glyphMetrics = getGlyphCacheMetrics();
      if (glyphMetrics.entries > 0) {
        console.log(
          `[Glyph L0.5] ${glyphMetrics.entries} entries, hit rate: ${(glyphMetrics.hitRate * 100).toFixed(1)}%, compression: ${(glyphMetrics.avgCompressionRatio * 100).toFixed(0)}%`
        );
      }

      // ── L0.5 Intercept 1: Case Context ──────────────────────────
      // Cache case context per caseId (10min TTL) — identical for every
      // message in a conversation, saves 1 DB query + 2 evidence/citation queries
      let caseContext: string | null = null;
      if (caseMatch) {
        const caseGlyphKey = `glyph:case:${caseMatch[1]}`;
        caseContext = getFragment(caseGlyphKey);
        if (caseContext) {
          console.log(`[Glyph L0.5] Case context HIT (${caseContext.length} chars)`);
        } else {
          caseContext = await loadCaseContext(caseMatch[1]);
          if (caseContext) {
            setFragment(caseGlyphKey, caseContext, FragmentType.CASE, 10 * 60_000);
          }
        }
      }

      // ── L0.5 Intercept 1b: Glossary Context ─────────────────────
      // Cache glossary matches per query hash (5min TTL).
      let glossaryContext: string | null = null;
      let glossaryMatches: Awaited<ReturnType<typeof fetchGlossaryMatches>> = null;
      const glossaryGlyphKey = `glyph:glossary:${createHash('md5').update(message).digest('hex').slice(0, 12)}`;
      glossaryContext = getFragment(glossaryGlyphKey);
      if (glossaryContext) {
        console.log(`[Glyph L0.5] Glossary context HIT (${glossaryContext.length} chars)`);
        glossaryMatches = await fetchGlossaryMatches(message).catch(() => null);
      } else {
        const glossaryPayload = await loadGlossaryPayload(message);
        glossaryContext = glossaryPayload.text;
        glossaryMatches = glossaryPayload.matches;
        if (glossaryContext) {
          setFragment(glossaryGlyphKey, glossaryContext, FragmentType.RAG, 5 * 60_000);
        }
      }

      // Code-intent gate: only run codebase retrieval for code-related queries
      const CODE_HINT =
        /(svelte|sveltekit|drizzle|ts-morph|playwright|hooks\.server|schema-postgres|route|endpoint|api\/|\.ts\b|\.svelte\b|stack trace|error|typescrip|build|vite|qdrant|rabbitmq|proto|grpc|function|handler|component|database|query|schema|migration|server)/i;
      const wantsCode =
        CODE_HINT.test(message) || message.includes('in this repo') || message.includes('codebase');
      const hasInlineAttachmentSource = message.includes('[ATTACHMENT SOURCE START]');

      // RAG + Codebase: retrieve context sources in parallel
      const caseUuid = caseMatch ? caseMatch[1] : undefined;
      const attachmentScopedDocs = attachmentSourceHash
        ? await retrieveAttachmentContextWithBudget(message, attachmentSourceHash, caseUuid)
        : [];

      // ── L0.5 Intercept 2: Codebase Context ──────────────────────
      // Cache codebase retrieval by query hash (5min TTL)
      let codebaseResult: {
        context: string;
        chunks: Array<{ relativePath: string; symbol: string; score: number }>;
      } | null = null;
      let codeGlyphHit = false;
      let summaryCardResult: Awaited<ReturnType<typeof retrieveSummaryCards>> | null = null;

      if (wantsCode) {
        const codeGlyphKey = `glyph:code:${createHash('md5').update(message).digest('hex').slice(0, 12)}`;
        const cachedCodeCtx = getFragment(codeGlyphKey);
        if (cachedCodeCtx) {
          codebaseResult = { context: cachedCodeCtx, chunks: [] };
          codeGlyphHit = true;
          console.log(`[Glyph L0.5] Codebase context HIT (${cachedCodeCtx.length} chars)`);
        }
      }

      // ── Pre-retrieval KAG: fetch case graph neighbors BEFORE vector search ──
      // Graph neighbor IDs become a Qdrant `should` filter that boosts
      // graph-connected documents during retrieval (not just post-retrieval).
      const preRetrievalStart = performance.now();
      let preRetrievalNeighbors: GraphNeighbor[] = [];
      let preRetrievalFilter: Record<string, unknown> | undefined;
      if (caseUuid) {
        preRetrievalNeighbors = await getCaseGraphNeighborIds(caseUuid).catch(() => []);
        if (preRetrievalNeighbors.length > 0) {
          preRetrievalFilter = buildGraphShouldFilter(preRetrievalNeighbors) ?? undefined;
          console.log(
            `[KAG Pre-Retrieval] ${preRetrievalNeighbors.length} neighbors → ` +
              `${preRetrievalFilter ? 'filter built' : 'no strong neighbors'}`
          );
        }
        logToolTrace({
          messageId: userMessageId,
          toolName: 'pre_retrieval_kag',
          args: { caseUuid },
          resultSummary: `Found ${preRetrievalNeighbors.length} neighbors. Filter built: ${!!preRetrievalFilter}`,
          durationMs: performance.now() - preRetrievalStart,
        });
      }

      // ── Neo4j Multi-Hop KAG: 2-3 hop Cypher traversal ──
      // Complements PG 1-hop with cross-case entity traversal.
      // Non-fatal: skipped if Neo4j unavailable.
      const neo4jStart = performance.now();
      let neo4jContext: string | null = null;
      if (caseUuid) {
        const neo4jNeighbors = await getNeo4jMultiHopNeighbors(caseUuid).catch(() => []);
        let uniqueCount = 0;
        if (neo4jNeighbors.length > 0) {
          // Deduplicate against PG neighbors
          const pgIds = new Set(preRetrievalNeighbors.map((n) => n.nodeId));
          const uniqueNeo4j = neo4jNeighbors.filter((n) => !pgIds.has(n.nodeId));
          uniqueCount = uniqueNeo4j.length;
          if (uniqueNeo4j.length > 0) {
            preRetrievalNeighbors = [...preRetrievalNeighbors, ...uniqueNeo4j];
            preRetrievalFilter = buildGraphShouldFilter(preRetrievalNeighbors) ?? undefined;
            neo4jContext = formatNeo4jContext(uniqueNeo4j);
            console.log(
              `[KAG Neo4j] ${uniqueNeo4j.length} unique multi-hop neighbors ` +
                `(${neo4jNeighbors.length} total, ${preRetrievalNeighbors.length} combined)`
            );
          }
        }
        logToolTrace({
          messageId: userMessageId,
          toolName: 'neo4j_kag',
          args: { caseUuid },
          resultSummary: `Found ${neo4jNeighbors.length} total neighbors, ${uniqueCount} unique. Context built: ${!!neo4jContext}`,
          durationMs: performance.now() - neo4jStart,
        });
      }

      // ── L0.5 Intercept: RAG Retrieval Cache (P2f) ──
      // Cache Qdrant retrieval results by (query, case) to skip embedding + search
      // on repeated queries within 2 minutes. Invalidated on new evidence upload.
      const ragGlyphKey = `glyph:rag:${createHash('md5')
        .update(message + (caseUuid ?? ''))
        .digest('hex')
        .slice(0, 12)}`;
      let ragGlyphHit = false;
      let cachedRagDocs: ContextDoc[] | null = null;
      if (!attachmentScopedDocs.length && !hasInlineAttachmentSource) {
        const cachedRag = getFragment(ragGlyphKey);
        if (cachedRag) {
          try {
            // GPU-accelerated JSON parsing via simdjson (5× faster for cached RAG docs)
            cachedRagDocs = fastJsonParse<ContextDoc[]>(cachedRag);
            ragGlyphHit = true;
            console.log(`[Glyph L0.5] RAG retrieval HIT (${cachedRagDocs?.length ?? 0} docs)`);
          } catch {}
        }
      }

      // ── Parent Atlas packet: fire-and-forget alongside other retrieval ──
      // routeQuery resolves from Redis hot cache (<5ms on hit) or builds from
      // NES/CHROM cards + SOM cluster. Non-fatal — null on any failure.
      const PARENT_ATLAS_HINT =
        /(redis|valkey|qdrant|som|ace|bifrost|query router|codebase|indexing|nes|chrom|parent atlas|mapping|card|svelte|drizzle|schema|route|endpoint|component|database|migration)/i;
      const wantsAtlas = PARENT_ATLAS_HINT.test(message);
      let atlasPacketPromise = wantsAtlas
        ? routeQuery({ query: message, limit: 5 }).catch(() => null)
        : Promise.resolve(null);

      const retrievalStart = performance.now();
      const [rawContextDocs, freshCodebaseResult, aceChunks, atlasResult] = await Promise.all([
        cachedRagDocs
          ? Promise.resolve(cachedRagDocs)
          : attachmentScopedDocs.length > 0
            ? Promise.resolve(attachmentScopedDocs)
            : hasInlineAttachmentSource
              ? Promise.resolve([])
              : retrieveContextWithBudget(
                  message,
                  RAG_MAX_CHUNKS,
                  PRELUDE_RAG_TIMEOUT_MS,
                  preRetrievalFilter,
                  caseUuid
                ),
        wantsCode && !codeGlyphHit
          ? loadCodebaseContext(message).catch(() => null)
          : Promise.resolve(null),
        // ACE chunks: fast PostgreSQL cache read (parallel with Qdrant)
        caseUuid
          ? fetchCachedACEChunks(caseUuid).catch(
              () => [] as Array<{ content: string; score: number; source: string }>
            )
          : Promise.resolve([] as Array<{ content: string; score: number; source: string }>),
        // Parent Atlas packet: NES/CHROM → SOM → AceFullPacket (Redis hot cache <5ms on hit)
        atlasPacketPromise,
      ]);
      const retrievalDuration = performance.now() - retrievalStart;

      logToolTrace({
        messageId: userMessageId,
        toolName: 'rag_retrieval',
        args: {
          wantsCode,
          codeGlyphHit,
          ragGlyphHit,
          caseUuid,
          limit: RAG_MAX_CHUNKS,
        },
        resultSummary: `Retrieved ${rawContextDocs.length} raw docs (Qdrant/Attachment), codeContext: ${!!freshCodebaseResult || !!codebaseResult}, aceChunks: ${aceChunks.length}`,
        durationMs: retrievalDuration,
      });

      // Cache fresh RAG results for 2 minutes
      if (!ragGlyphHit && rawContextDocs.length > 0 && !attachmentScopedDocs.length) {
        try {
          const ragJson = JSON.stringify(rawContextDocs);
          if (ragJson.length < 60000) {
            // Stay under glyph 65535 byte limit
            setFragment(ragGlyphKey, ragJson, FragmentType.RAG, 2 * 60_000);
          }
        } catch {}
      }

      // If we got fresh codebase context, cache it in L0.5
      if (freshCodebaseResult && !codeGlyphHit) {
        codebaseResult = freshCodebaseResult;
        const codeGlyphKey = `glyph:code:${createHash('md5').update(message).digest('hex').slice(0, 12)}`;
        setFragment(codeGlyphKey, freshCodebaseResult.context, FragmentType.CODE, 5 * 60_000);
      }

      if (wantsCode) {
        summaryCardResult = await retrieveSummaryCards(message, {
          limit: 8,
        }).catch(() => null);
        if (summaryCardResult?.cards.length) {
          send({
            id,
            type: 'summary_cards',
            queryHash: summaryCardResult.queryHash,
            cacheHit: summaryCardResult.cacheHit,
            source: summaryCardResult.source,
            qdrantCollection: summaryCardResult.qdrantCollection,
            cards: summaryCardResult.cards,
          });
          send({
            id,
            type: 'retrieval_refinement',
            mode: 'summary_cards',
            selectedCount: summaryCardResult.cards.length,
            topScore: summaryCardResult.cards[0]?.score ?? 0,
            redisKey: summaryCardResult.cacheKey,
            cacheHit: summaryCardResult.cacheHit,
            qdrantScore: summaryCardResult.cards[0]?.qdrantScore ?? null,
          });
          send({
            id,
            type: 'context_packet',
            format: 'summary_cards',
            hash: summaryCardResult.packetHash,
            data: summaryCardResult.packetSection,
          });
        }
      }

      // ── Merge ACE chunks into context docs (deduplicate by content prefix) ──

      if (aceChunks.length > 0) {
        const existingPrefixes = new Set(rawContextDocs.map((d) => d.content.slice(0, 100)));
        for (const ac of aceChunks) {
          if (!existingPrefixes.has(ac.content.slice(0, 100))) {
            rawContextDocs.push({
              content:
                ac.content.length > RAG_CHUNK_MAX_CHARS
                  ? ac.content.slice(0, RAG_CHUNK_MAX_CHARS) + '...'
                  : ac.content,
              similarity: ac.score,
              documentId: `ace_chunks:${ac.source}`,
            });
            existingPrefixes.add(ac.content.slice(0, 100));
          }
        }
        console.log(
          `[ACE→SSE] Merged ${aceChunks.length} ace_chunks (${rawContextDocs.length} total context docs)`
        );
      }

      // ── Corrective RAG: auto-reformulate query on low retrieval scores ──
      const correctiveStart = performance.now();
      const {
        docs: correctedDocs,
        reformulated,
        newQuery,
      } = await correctiveRetrieval(message, rawContextDocs, caseUuid);
      const correctiveDuration = performance.now() - correctiveStart;

      logToolTrace({
        messageId: userMessageId,
        toolName: 'corrective_rag',
        args: {
          originalQuery: message,
          initialDocCount: rawContextDocs.length,
        },
        resultSummary: `Reformulated: ${reformulated}. New query: "${newQuery ?? ''}". Final doc count: ${correctedDocs.length}`,
        durationMs: correctiveDuration,
      });

      // ── Auto-Backfill: if retrieval still returns no useful results, research in background ──
      if (
        shouldBackfill(correctedDocs) &&
        !hasInlineAttachmentSource &&
        !attachmentScopedDocs.length
      ) {
        triggerBackfillAsync({
          query: reformulated ? (newQuery ?? message) : message,
          conversationId,
          caseId: caseUuid,
        });
      }

      // ── Query-time entity extraction (zero-cost regex) ──
      const queryEntities = extractLegalTags(message);
      if (queryEntities.statutes.length || queryEntities.cases.length) {
        console.log(
          `[Entity] Query entities: ${queryEntities.statutes.length} statutes, ${queryEntities.cases.length} cases`
        );
      }

      // ── DAG ordering: reorder context by citation dependency ──
      const dagOrderStart = performance.now();
      let contextDocs = await dagOrderContext(correctedDocs, caseUuid);
      const dagOrderDuration = performance.now() - dagOrderStart;

      logToolTrace({
        messageId: userMessageId,
        toolName: 'dag_ordering',
        args: { caseUuid, docCount: correctedDocs.length },
        resultSummary: `DAG reordered ${contextDocs.length} docs`,
        durationMs: dagOrderDuration,
      });

      // ── Authority Chain Drill-Down (P4): multi-hop statute/case expansion ──
      // When top results cite specific statutes or cases, embed those citations
      // and search for their full text to give the LLM primary authority sources.
      const authChainStart = performance.now();
      let authResultExpanded = 0;
      let authHops = 0;
      let authStatutesCount = 0;
      let authCasesCount = 0;
      {
        const authQueryVector = await embedSemanticQuery(message);
        if (authQueryVector && contextDocs.length > 0) {
          const embedAuthority: EmbedFn = embedSemanticQuery;

          const authResult = await authorityChainExpansion(
            authQueryVector,
            contextDocs,
            embedAuthority,
            { qdrantUrl: QDRANT_URL }
          ).catch(() => ({
            docs: contextDocs,
            hops: 0,
            expanded: 0,
            authorities: { statutes: [] as string[], cases: [] as string[] },
          }));

          authResultExpanded = authResult.expanded;
          authHops = authResult.hops;
          authStatutesCount = authResult.authorities?.statutes?.length ?? 0;
          authCasesCount = authResult.authorities?.cases?.length ?? 0;

          if (authResult.expanded > 0) {
            contextDocs = authResult.docs.map((r) => ({
              content: r.content,
              similarity: r.score,
              documentId: r.sourceId ?? r.id,
              sourceId: r.sourceId,
              model: r.metadata?.['model'] as string | undefined,
            }));
          }
        }
      }
      if (authResultExpanded > 0) {
        logToolTrace({
          messageId: userMessageId,
          toolName: 'authority_chain',
          args: { hops: authHops },
          resultSummary: `Expanded ${authResultExpanded} authorities (statutes: ${authStatutesCount}, cases: ${authCasesCount})`,
          durationMs: performance.now() - authChainStart,
        });
      }

      const contextUsed = contextDocs.map((d) => d.documentId);

      // ── L0.5 Intercept 3: KAG Graph Context ─────────────────────
      // Cache graph traversal by evidence ID set (10min TTL)
      const graphContextStart = performance.now();
      let graphContext: {
        context: string;
        neighbors: GraphNeighbor[];
      } | null = null;
      let graphContextCacheHit = false;
      if (contextDocs.length > 0) {
        const evidenceIds = contextDocs
          .map((d) => d.sourceId ?? d.documentId.split(':').pop())
          .filter((id): id is string => !!id);

        const kagGlyphKey = `glyph:kag:${createHash('md5').update(evidenceIds.sort().join(',')).digest('hex').slice(0, 12)}`;
        const cachedKag = getFragment(kagGlyphKey);
        if (cachedKag) {
          graphContext = { context: cachedKag, neighbors: [] };
          graphContextCacheHit = true;
          console.log(`[Glyph L0.5] KAG graph context HIT (${cachedKag.length} chars)`);
        } else {
          graphContext = await getGraphContext(evidenceIds, caseUuid).catch(() => null);
          if (graphContext) {
            setFragment(kagGlyphKey, graphContext.context, FragmentType.KAG, 10 * 60_000);
          }
        }
        logToolTrace({
          messageId: userMessageId,
          toolName: 'graph_context',
          args: { caseUuid, evidenceCount: evidenceIds.length },
          resultSummary: `Cache Hit: ${graphContextCacheHit}. Neighbors found: ${graphContext?.neighbors?.length ?? 0}. Context chars: ${graphContext?.context?.length ?? 0}`,
          durationMs: performance.now() - graphContextStart,
        });
      }

      // ── Graph-Informed Retrieval Expansion (P0 KAG Gap Fix) ──
      // Use graph neighbors to EXPAND the retrieval set, not just re-rank.
      // Fetches the query vector from embedding cache (stored by retrieveContext).
      const graphExpandStart = performance.now();
      let expandedCount = 0;
      if (graphContext?.neighbors?.length) {
        const queryVector = await embedSemanticQuery(message);
        if (queryVector) {
          const expandInput = contextDocs.map((d) => ({
            id: d.documentId,
            kind: 'legal_doc' as const,
            source: 'qdrant' as const,
            content: d.content,
            score: d.similarity,
            tags: [],
            sourceId: d.sourceId ?? d.documentId,
          }));
          const expandResult = await graphExpandRetrieval(
            queryVector,
            expandInput,
            graphContext.neighbors,
            { qdrantUrl: QDRANT_URL, collections: RAG_COLLECTIONS }
          ).catch((err) => {
            console.warn(
              '[KAG Expand] Graph expansion failed (non-fatal):',
              (err as Error)?.message ?? err
            );
            return expandInput;
          });
          expandedCount = Math.max(0, expandResult.length - expandInput.length);
          contextDocs = expandResult.map((r) => ({
            content: r.content,
            similarity: r.score,
            documentId: r.sourceId ?? r.id,
            sourceId: r.sourceId,
            model: r.metadata?.['model'] as string | undefined,
          }));
        }
        logToolTrace({
          messageId: userMessageId,
          toolName: 'graph_informed_retrieval',
          args: { neighborsCount: graphContext.neighbors.length },
          resultSummary: `Expanded retrieval by ${expandedCount} extra documents. Total count: ${contextDocs.length}`,
          durationMs: performance.now() - graphExpandStart,
        });
      }

      // ── Graph authority scoring: strength + confidence weighted re-ranking ──
      // Combines pre-retrieval neighbors (from case graph) with post-retrieval neighbors
      const allGraphNeighbors = [...preRetrievalNeighbors, ...(graphContext?.neighbors ?? [])];
      if (allGraphNeighbors.length > 0) {
        contextDocs = applyGraphAuthorityScoring(contextDocs, allGraphNeighbors);
      }

      // ── Fire-and-forget: persist top context docs to ace_chunks for future cache hits ──
      if (caseUuid && contextDocs.length > 0) {
        const aceRows = contextDocs
          .filter((d) => !d.documentId.startsWith('ace_chunks:'))
          .map((d) => ({ content: d.content, score: d.similarity, source: d.documentId }));
        if (aceRows.length > 0) {
          persistACEChunks(caseUuid, aceRows, [], []).catch((err) =>
            console.warn(
              '[ACE persist] SSE chat fire-and-forget failed:',
              (err as Error)?.message ?? err
            )
          );
        }
      }

      // ── ACE Policy Decision (P2-A fix: compute before systemPrompt so budget limits apply) ──
      const ssePolicyContext: ACEContext = {
        userProfile: null,
        caseContext,
        glossaryMatches,
        ragChunks: contextDocs.map((d) => ({
          id: d.documentId,
          kind: 'legal_doc' as const,
          source: 'qdrant' as const,
          content: d.content,
          score: d.similarity,
          tags: [],
          sourceId: d.sourceId ?? d.documentId,
        })),
        kbChunks: [],
        caseChunks: [],
        docChunks: [],
        kagNeighbors:
          graphContext?.neighbors?.map((n) => ({
            nodeId: n.nodeId,
            title: n.title,
            relationship: n.connectionType,
          })) ?? [],
        chatHistory: conversationHistory
          .filter(
            (m): m is { role: 'user' | 'assistant' | 'system'; content: string } =>
              m.role === 'user' || m.role === 'assistant' || m.role === 'system'
          )
          .map((m) => ({ role: m.role, content: m.content })),
        entities: {
          statutes: queryEntities.statutes,
          cases: queryEntities.cases,
          persons: [],
          organizations: [],
          dates: [],
        },
        practiceTemplate: null,
        queryTags: [...queryEntities.statutes.slice(0, 3), ...queryEntities.cases.slice(0, 3)],
        webSearchContext: null,
        persona: 'neutral',
        evidenceMetadata: null,
        evidenceConnections: null,
        userAnalyticsContext: null,
        codebaseContext:
          codebaseResult?.chunks.map((chunk) => ({
            filePath: chunk.relativePath,
            content: chunk.symbol,
            score: chunk.score,
          })) ?? null,
        policyDecision: null,
      };
      const policyDecision: ACEPolicyDecision = determineACEPolicy(message, ssePolicyContext);
      // Apply budget limit: slice contextDocs to policy-determined chunk count before injecting into prompt
      const promptDocs = contextDocs.slice(0, policyDecision.budget.limits.mergedChunkCount);

      // ── Graph-aware KV prefix (≤150ms timeout, never blocks inference) ──────
      // buildGraphAwarePrefix pulls RL policy (L0), recent research summaries
      // (L1 Redis ZSET → L2 Postgres pgvector), DYM suggestions, and fires a
      // background crawl if the index is empty (L3). The returned prefix is
      // deterministic for a given RL policy + research index snapshot, so
      // llama-server's KV cache reuses it across many queries sharing the same
      // knowledge anchors. Fire-and-forget warm happens inside buildAndWarmPrefix.
      let graphAwarePrefix = '';
      try {
        const { buildAndWarmPrefix } = await import('$lib/server/inference/turbo-prefix-cache.js');
        graphAwarePrefix = await Promise.race([
          buildAndWarmPrefix(message, { caseContext: caseContext ?? undefined }),
          new Promise<string>((_, reject) => setTimeout(reject, 150)),
        ]);
      } catch {
        /* non-fatal — proceed without graph context */
      }

      // Base role instructions. If we got a graph-aware prefix (which already
      // includes the base role instructions), use it directly; otherwise fall
      // back to the hardcoded base so the prompt is never empty.
      let systemPrompt =
        graphAwarePrefix ||
        'You are a legal AI assistant specialized in prosecutor and detective workflows. ' +
          'Provide accurate, detailed, and actionable legal analysis. ' +
          'Always cite relevant statutes and case law when possible. ' +
          'When retrieved source context is provided, answer from that context first, quote or summarize the strongest source directly, and do not claim that you lack access to the provided materials.';

      if (message.includes('[ATTACHMENT SOURCE START]')) {
        systemPrompt +=
          '\n\n[ATTACHMENT HANDLING RULES] The user message already contains attachment source text inline between [ATTACHMENT SOURCE START] and [ATTACHMENT SOURCE END]. Treat that text as a provided source document. Do not ask the user to provide the attachment, the excerpt, or the file contents again.';
      }

      // Inject current page context so assistant knows what the user is viewing
      if (currentRoute) {
        const pageLabel = describeRoute(currentRoute);
        systemPrompt +=
          `\n\n[PAGE CONTEXT — IMPORTANT] ` +
          `The user is chatting from within the application. Their current page is: ${pageLabel} (route: ${currentRoute}). ` +
          'You KNOW what page they are on because the application tells you. ' +
          'When they ask "what page am I on" or reference "this page", "this screen", "what I see", ' +
          `answer with: "${pageLabel}". Do NOT say you cannot see their screen — you have page context from the app.`;
      }

      // Inject case context (case details, evidence, citations)
      // Skip if the graph-aware prefix already included it via buildAndWarmPrefix
      if (caseContext && !graphAwarePrefix) {
        systemPrompt += `\n\n${caseContext}`;
      }

      // Inject uploaded document context from chat attachments
      const documentContext = await fetchChatDocumentContext(conversationId);
      if (documentContext) {
        systemPrompt += `\n\n${documentContext}`;
      }

      if (glossaryContext) {
        systemPrompt += `\n\n${glossaryContext}`;
      }

      // Inject RAG context (vector-similar documents, DAG-ordered, budget-capped by ACE policy)
      if (promptDocs.length > 0) {
        const contextText = promptDocs
          .map((d, i) => `[Source ${i + 1} (relevance: ${d.similarity.toFixed(2)})] ${d.content}`)
          .join('\n\n');
        systemPrompt += `\n\n## Retrieved Evidence (${promptDocs.length} sources${reformulated ? ', query-corrected' : ''})\n${contextText}`;
        systemPrompt +=
          '\n\n## Source Citation Rules (MANDATORY)' +
          '\n1. When answering factual questions, START with the highest-relevance source.' +
          '\n2. QUOTE a short phrase from the strongest source (use "..." quotation marks) then summarize.' +
          '\n3. Always cite sources as [Source N] — e.g. "According to [Source 1], ..."' +
          '\n4. If sources conflict, present both sides with their source numbers.' +
          '\n5. NEVER say "I don\'t have access to" or "I can\'t see" when source context IS provided above.' +
          '\n6. If no source is relevant to the question, say so explicitly rather than fabricating.';
        if (promptDocs.some((d) => d.documentId.startsWith('legal_chunks:'))) {
          systemPrompt +=
            '\n7. "Cal. ... §" sources were found by keyword matching and are often off topic. The statute library is incomplete: whole California codes are missing. Cite one only if its text answers the question. If none does, say the relevant statute is not in the loaded sources. This overrides rules 1 and 2.';
        }
      }

      // Inject KAG graph neighbors (related evidence from knowledge graph)
      if (graphContext) {
        systemPrompt += `\n${graphContext.context}`;
      }

      // Inject Neo4j multi-hop graph context (cross-case connections)
      if (neo4jContext) {
        systemPrompt += neo4jContext;
      }

      // Inject summary-card context (compact retrieval refinement packet)
      if (summaryCardResult?.cards.length) {
        systemPrompt += `\n\n${buildSummaryCardPromptSection(summaryCardResult.cards)}`;
      }

      // Inject codebase context (recall→rerank pipeline)
      if (codebaseResult) {
        systemPrompt += `\n\n${codebaseResult.context}`;
      }

      // Inject Parent Atlas packet (NES/CHROM source_refs + feature_ids + lane_ids + qdrant_hits + redis_hot_keys)
      const atlasPacket = atlasResult?.packet ?? null;
      if (atlasPacket) {
        const refs  = atlasPacket.source_refs?.slice(0, 6).join(', ')       || '';
        const feats = atlasPacket.feature_ids?.slice(0, 4).join(', ')       || '';
        const lanes = atlasPacket.lane_ids?.slice(0, 4).join(', ')          || '';
        const clust = atlasPacket.cluster_id ?? '';
        const qdrantHits = atlasPacket.qdrant_point_ids?.slice(0, 4).join(', ') || '';
        const hotKeys = atlasPacket.redis_hot_keys?.slice(0, 4).join(', ')  || '';
        const parts: string[] = [];
        if (refs)       parts.push(`Source refs: ${refs}`);
        if (feats)      parts.push(`Features: ${feats}`);
        if (lanes)      parts.push(`Lanes: ${lanes}`);
        if (clust)      parts.push(`SOM cluster: ${clust}`);
        if (qdrantHits) parts.push(`Qdrant hits: ${qdrantHits}`);
        if (hotKeys)    parts.push(`Redis hot keys: ${hotKeys}`);
        // Inject ranked snippet text so the model can actually answer from codebase context
        const snippetText = atlasPacket.prompt_context ?? '';
        if (snippetText && snippetText.length > 50) {
          systemPrompt += `\n\n## Codebase Context (Atlas)\n${snippetText.slice(0, 3000)}`;
        } else if (parts.length) {
          systemPrompt += `\n\n## Atlas Context\n${parts.join('\n')}`;
        }
        // Fire engram transition for bigram memory (non-blocking): cluster_id → query
        recordEngramTransition(clust || 'parent-atlas', message).catch(() => {});
      }


      // Inject emotion context from client-side detection (text + face + behavioral)
      if (emotionPrompt) {
        systemPrompt += `\n${emotionPrompt}`;
      }

      // Inject user analytics context (search patterns, graph neighbors, similar past queries)
      const chatUserId = (locals as { user?: { id?: string } })?.user?.id;
      if (chatUserId) {
        try {
          const { fetchUserAnalyticsContext } = await import(
            '$lib/server/ace/user-analytics-context.js'
          );
          const analyticsCtx = await fetchUserAnalyticsContext(chatUserId, message, caseUuid);
          if (analyticsCtx) {
            systemPrompt += `\n\n${analyticsCtx}`;
          }
        } catch {
          // Analytics context unavailable — non-fatal
        }
      }

      // ── Agentic Tool Calling: pre-stream tool detection ──────────
      // If enableTools is true (default for case-bound sessions), do a quick
      // non-streaming pass to check if the LLM wants to call tools (web search,
      // glossary, RAG). Tool results are injected into the system prompt.
      // ssePolicyContext + policyDecision computed above (before systemPrompt build).

      let toolResults: ContextualToolResult[] = [];
      const shouldRunTools = enableTools ?? !!caseMatch;
      if (shouldRunTools && !hasInlineAttachmentSource) {
        try {
          const { LLAMA_SERVER_BASE_URL, LOCAL_VLM_MODEL } = await import(
            '$lib/server/ai/local-llama-provider.js'
          );
          const { runToolDetectionPass } = await import('$lib/server/ai/contextual-tools.js');
          toolResults = await Promise.race([
            runToolDetectionPass(
              LLAMA_SERVER_BASE_URL,
              LOCAL_VLM_MODEL,
              systemPrompt,
              conversationHistory,
              message,
              getChatModelKeepAlive(),
              {
                message,
                caseId: caseUuid,
                retrievalConfidence: policyDecision.retrievalConfidence,
                parameterHints: {
                  query: message,
                  caseId: caseUuid,
                },
              }
            ),
            new Promise<typeof toolResults>((resolve) => setTimeout(() => resolve([]), 10_000)),
          ]);
          if (toolResults.length > 0) {
            const toolContext = toolResults
              .filter((r) => r.ok && r.result)
              .map((r) => `[Tool: ${r.tool}] ${r.result}`)
              .join('\n\n');
            if (toolContext) {
              systemPrompt += `\n\n## Tool Results\n${toolContext}`;
            }
            console.log(
              `[SSE Chat] Tool detection: ${toolResults.length} tool(s) called — ` +
                toolResults.map((r) => `${r.tool}:${r.durationMs}ms`).join(', ')
            );
          }
        } catch (toolErr) {
          console.warn(
            '[SSE Chat] Tool detection failed (non-fatal):',
            toolErr instanceof Error ? toolErr.message : toolErr
          );
        }
      }

      // ── TurboQuant KV prefix warm (fallback) ─────────────────────────────
      // buildAndWarmPrefix (called above) already fires the KV warm for the
      // stable graph-aware prefix. Only fall back here if the prefix build
      // timed out so the GPU slot still gets warmed with the ACE system prompt.
      if (!graphAwarePrefix) {
        import('$lib/server/inference/turbo-prefix-cache.js')
          .then(({ warmTurboQuantKvCache }) => {
            warmTurboQuantKvCache(systemPrompt).catch(() => {});
          })
          .catch(() => {});
      }

      let fullResponse = '';

      // Versioned synthesis cache check (case-scoped, version-stamped)
      const synthCaseId = caseMatch?.[1];
      let synthCaseVersion = 0;
      let versionedSynthHit = false;
      if (synthCaseId && !hasInlineAttachmentSource) {
        synthCaseVersion = await getCaseVersion(synthCaseId);
        const sKey = synthesisKey.forQuery(
          synthCaseId,
          message,
          model ?? 'LLM_MODEL_ID',
          'v1',
          synthCaseVersion
        );
        const memHit = getFromMemoryCache(sKey);
        if (memHit.found && typeof (memHit.value as any)?.response === 'string') {
          fullResponse = (memHit.value as any).response;
          versionedSynthHit = true;
          console.log(`[SSE Chat] Versioned synthesis cache HIT (memory, v${synthCaseVersion})`);
        } else {
          try {
            const { getFromRedisCache } = await import('$lib/server/cache.js');
            const parsed = await getFromRedisCache<{ response?: string }>(sKey);
            if (parsed?.response) {
              fullResponse = parsed.response;
              versionedSynthHit = true;
              console.log(`[SSE Chat] Versioned synthesis cache HIT (redis, v${synthCaseVersion})`);
            }
          } catch {
            /* miss */
          }
        }
      }

      // ── L1: Redis Exact-Match Cache (2ms on hit, 1,436× speedup) ──
      let cacheResult: Awaited<ReturnType<typeof lookupCachedResponseWithBudget>> = { hit: false };

      if (!versionedSynthHit && !hasInlineAttachmentSource) {
        // Try Redis L1 exact-match first (instant 2ms lookup)
        try {
          const { generateCacheKey, getExactMatchCache } = await import(
            '$lib/server/cache/redis-exact-match.js'
          );
          const exactCacheKey = generateCacheKey({
            model: model ?? 'LLM_MODEL_ID',
            messages: [
              { role: 'system', content: systemPrompt },
              ...conversationHistory,
              { role: 'user', content: message },
            ],
            temperature: 0.7,
            maxTokens: 2048,
          });

          const exactMatch = await getExactMatchCache(exactCacheKey);
          if (exactMatch) {
            console.log(
              `[SSE Chat] L1 Redis EXACT-MATCH HIT (${exactMatch.backend}) — instant return`
            );
            cacheResult = {
              hit: true,
              response: exactMatch.content,
              similarity: 1.0,
              model: exactMatch.model,
              cachedAt: new Date().toISOString(),
              confidence: 0.95,
            };
          }
        } catch (l1Err) {
          console.warn('[SSE Chat] L1 Redis cache check failed:', l1Err);
          // Continue to L2 semantic cache on error
        }
      }

      // ── L2: Fallback to Qdrant Semantic Cache (500ms, similarity threshold) ──
      if (!cacheResult.hit) {
        cacheResult = versionedSynthHit
          ? { hit: true, response: fullResponse, similarity: 1.0 }
          : hasInlineAttachmentSource
            ? { hit: false }
            : await lookupCachedResponseWithBudget({
                query: message,
                context: systemPrompt,
                model: model ?? 'LLM_MODEL_ID',
              });
      }

      if (cacheResult.hit && cacheResult.response) {
        // Cache HIT — stream the cached response in chunks to simulate live streaming
        console.log(`[SSE Chat] Cache HIT — similarity: ${cacheResult.similarity?.toFixed(3)}`);
        fullResponse = cacheResult.response;

        // Simulate streaming by sending chunks (improves UX, user sees progressive output)
        const chunkSize = 50; // characters per chunk
        for (let i = 0; i < fullResponse.length; i += chunkSize) {
          const chunk = fullResponse.slice(i, i + chunkSize);
          send({
            id,
            role: 'assistant',
            content: fullResponse.slice(0, i + chunkSize),
            status: 'streaming',
          });
          // Small delay to simulate natural typing speed
          await new Promise((resolve) => setTimeout(resolve, 20));
        }

        // Build confidence factors (use cached values if available)
        const topScore =
          contextDocs.length > 0 ? Math.max(...contextDocs.map((d) => d.similarity)) : null;

        const confidenceFactors: ConfidenceFactors = {
          caseContext: caseContext !== null,
          ragHits: contextDocs.length,
          topScore,
          embeddingModel: EMBEDDING_MODEL,
          codebaseHits: codebaseResult?.chunks.length ?? 0,
          kagNeighbors: graphContext?.neighbors.length ?? 0,
        };

        let confidence = cacheResult.confidence ?? 0.8; // Use cached confidence or default

        // Extract citations
        const extractedCitations = extractResponseCitations(fullResponse, contextDocs);

        // Persist assistant message
        const assistantMetadata = JSON.stringify({
          confidence,
          confidenceFactors,
          policyDecision,
          contextUsed: {
            case: caseContext !== null,
            glossaryMatches: serializeGlossaryMatches(glossaryMatches),
            ragDocIds: contextUsed,
            ragScores: contextDocs.map((d) => ({
              id: d.documentId,
              score: d.similarity,
            })),
            codebaseChunks:
              codebaseResult?.chunks.map((c) => ({
                path: c.relativePath,
                symbol: c.symbol,
                score: c.score,
              })) ?? [],
            citations: extractedCitations,
          },
          conversationTurns: conversationHistory.length,
          model: model ?? 'LLM_MODEL_ID',
          glossaryMatches: serializeGlossaryMatches(glossaryMatches),
          cachedResponse: true,
          cachedAt: cacheResult.cachedAt,
          ...(toolResults.length > 0 ? { toolResults } : {}),
        });

        try {
          await db.insert(chatMessages).values({
            id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            chatId: conversationId,
            userId: actorId,
            role: 'assistant',
            content: fullResponse,
            metadata: assistantMetadata,
            ...(caseUuidForDb ? { caseId: caseUuidForDb } : {}),
          });
        } catch (dbErr) {
          console.warn(
            '[SSE Chat] Failed to persist cached assistant message:',
            dbErr instanceof Error ? dbErr.message : dbErr
          );
        }

        send({
          id,
          role: 'assistant',
          content: fullResponse,
          status: 'done',
          confidence,
          confidenceFactors,
          contextUsed,
          citations: extractedCitations,
          glossaryMatches: serializeGlossaryMatches(glossaryMatches),
          conversationTurns: conversationHistory.length,
          cachedResponse: true,
          policyDecision,
          ...(toolResults.length > 0 ? { toolResults } : {}),
        });

        controller.close();
        return;
      }

      // Cache MISS — streaming inference cascade: TRT-LLM → Triton → llama-server
      try {
        // Build the shared multi-turn chat message payload.
        // Prepend page context to the user message so the model sees it inline
        let augmentedMessage = message;
        if (currentRoute) {
          const pageLabel = describeRoute(currentRoute);
          augmentedMessage = `[I am currently viewing: ${pageLabel}]\n\n${message}`;
        }

        // Flatten conversation into a single prompt for TRT-LLM/Triton (non-chat APIs)
        const flatPrompt = [
          `<|system|>\n${systemPrompt}`,
          ...conversationHistory.map(
            (m: { role: string; content: string }) => `<|${m.role}|>\n${m.content}`
          ),
          `<|user|>\n${augmentedMessage}`,
          '<|assistant|>',
        ].join('\n');

        const chatMessages = [
          { role: 'system', content: systemPrompt },
          ...conversationHistory,
          { role: 'user', content: augmentedMessage },
        ];

        const llmStreamStart = performance.now();
        let tokenSeq = 0;
        const inferenceBackend: { value: 'tensorrt' | 'triton' | 'llama-server' | 'cache' | 'unavailable' } = { value: 'unavailable' };

        await traceLLM(
          'sse-chat-generation',
          {
            model: model ?? 'LLM_MODEL_ID',
            backend: 'auto',
            prompt: flatPrompt,
            policyAction: policyDecision.action,
            budgetTier: policyDecision.budget.tier,
            retrievalConfidence: policyDecision.retrievalConfidence,
          },
          async (generation) => {
            // Helper: consume an async generator and stream chunks to client
            const consumeStream = async (
              stream: AsyncGenerator<{ content: string; done: boolean }>
            ) => {
              for await (const chunk of stream) {
                if (chunk.done) break;
                if (chunk.content) {
                  fullResponse += chunk.content;
                  send({ id, role: 'assistant', content: fullResponse, status: 'streaming' });
                  produceTokenChunk(conversationId, tokenSeq++, chunk.content).catch((err) => {
                    console.warn(
                      '[SSE chat] token chunk persist failed:',
                      (err as Error)?.message ?? err
                    );
                  });
                }
              }
            };

            // ── Tier 0: Redis L1 Exact-Match Cache (instant, 5ms on hit) ──
            let streamed = false;
            let cacheHit = false;

            try {
              const cachedResponse = await getCachedStreamResponse(chatMessages, {
                model: model ?? 'LLM_MODEL_ID',
                temperature: 0.7,
                maxTokens: 2048,
              });

              if (cachedResponse) {
                console.log('[SSE chat] Redis L1 cache HIT — streaming cached response');
                cacheHit = true;
                streamed = true;
                inferenceBackend.value = 'cache';

                // Stream cached response chunk-by-chunk using the consumeStream helper
                await consumeStream(
                  streamCachedResponse(cachedResponse, {
                    chunkSize: 5,
                    chunkDelayMs: 20,
                  })
                );

                fullResponse = cachedResponse;
              }
            } catch (cacheErr) {
              console.warn('[SSE chat] Redis L1 cache check failed (non-fatal):', cacheErr);
              // Continue to live inference
            }

            // ── Tier 1: TRT-LLM streaming (fastest, requires GPU lease) ──
            if (!streamed) {
              try {
                const trtHealthy = await trtHealthCheck().catch(() => false);
                if (trtHealthy) {
                  const lease = await acquireGpuLease('tensorrt', 120).catch(() => null);
                  if (lease) {
                    try {
                      await consumeStream(streamTrtLLM({ prompt: flatPrompt, temperature: 0.7 }));
                      inferenceBackend.value = 'tensorrt';
                      streamed = true;
                    } finally {
                      releaseGpuLease('tensorrt').catch((e) =>
                        console.warn('[sse/chat] GPU lease release failed:', e)
                      );
                    }
                  }
                }
              } catch (trtErr) {
                console.warn(
                  '[SSE chat] TRT-LLM streaming failed:',
                  (trtErr as Error)?.message ?? trtErr
                );
              }
            }

            // ── Tier 2: Triton streaming (GPU, no arbiter needed — separate server) ──
            if (!streamed) {
              try {
                const tritonHealthy = await tritonHealthCheck().catch(() => false);
                if (tritonHealthy) {
                  await consumeStream(streamTritonLLM({ prompt: flatPrompt, temperature: 0.7 }));
                  inferenceBackend.value = 'triton';
                  streamed = true;
                }
              } catch (tritonErr) {
                console.warn(
                  '[SSE chat] Triton streaming failed:',
                  (tritonErr as Error)?.message ?? tritonErr
                );
              }
            }

            // ── Tier 3: Llama-Server / TurboQuant streaming (development fallback) ──
            if (!streamed) {
              try {
                const { LLAMA_SERVER_BASE_URL, LOCAL_VLM_MODEL } = await import(
                  '$lib/server/ai/local-llama-provider.js'
                );
                const tqRes = await fetch(`${LLAMA_SERVER_BASE_URL}/chat/completions`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    model: LOCAL_VLM_MODEL,
                    messages: chatMessages,
                    stream: true,
                    temperature: 0.7,
                    max_tokens: 2048,
                  }),
                });

                if (tqRes.ok && tqRes.body) {
                  const reader = tqRes.body.getReader();
                  const decoder = new TextDecoder();

                  while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;

                    const text = decoder.decode(value, { stream: true });
                    for (const line of text.split('\n').filter((l) => l.startsWith('data: '))) {
                      const payload = line.slice(6).trim();
                      if (payload === '[DONE]') break;
                      try {
                        const parsed = JSON.parse(payload);
                        const delta = parsed.choices?.[0]?.delta;
                        const chunk = delta?.content ?? '';
                        if (chunk) {
                          fullResponse += chunk;
                          send({ id, role: 'assistant', content: fullResponse, status: 'streaming' });
                          produceTokenChunk(conversationId, tokenSeq++, chunk).catch((err) => {
                            console.warn(
                              '[SSE chat] token chunk persist failed:',
                              (err as Error)?.message ?? err
                            );
                          });
                        }
                      } catch {
                        // skip malformed JSON lines
                      }
                    }
                  }
                  inferenceBackend.value = 'llama-server';
                  streamed = true;
                }
              } catch (tqErr) {
                console.warn(
                  '[SSE chat] llama-server streaming failed:',
                  (tqErr as Error)?.message ?? tqErr
                );
              }
            }

            generation.end({
              output: fullResponse.slice(0, 4000),
              usage: {
                completionTokens: tokenSeq,
                totalTokens: tokenSeq,
              },
              statusMessage: inferenceBackend.value,
            });
          }
        );

        // Store in Redis L1 cache for future instant retrieval (fire-and-forget)
        // Note: cacheHit tracking removed - always attempt to cache successful responses
        if (fullResponse) {
          storeCachedStreamResponse(chatMessages, fullResponse, {
            model: model ?? 'LLM_MODEL_ID',
            temperature: 0.7,
            maxTokens: 2048,
          }).catch((cacheErr) => {
            console.warn('[SSE chat] Redis L1 cache storage failed (non-fatal):', cacheErr);
          });
        }

        // Trim the token stream to prevent unbounded growth
        trimTokenStream(conversationId, 2000).catch((err) => {
          console.warn('[SSE chat] token stream trim failed:', (err as Error)?.message ?? err);
        });

        // Build confidence factors (auditable)
        const topScore =
          contextDocs.length > 0 ? Math.max(...contextDocs.map((d) => d.similarity)) : null;

        const confidenceFactors: ConfidenceFactors = {
          caseContext: caseContext !== null,
          ragHits: contextDocs.length,
          topScore,
          embeddingModel: EMBEDDING_MODEL,
          codebaseHits: codebaseResult?.chunks.length ?? 0,
          kagNeighbors: graphContext?.neighbors.length ?? 0,
        };

        // Confidence: base 0.4, +0.15 for case context, +0.05 per RAG hit, +0.15 for high-quality top hit
        let confidence = 0.4;
        if (caseContext) confidence += 0.15;
        if (contextDocs.length > 0) {
          confidence += Math.min(contextDocs.length * 0.05, 0.25);
        }
        if (topScore !== null && topScore > 0.6) {
          confidence += 0.15;
        }
        if (codebaseResult && codebaseResult.chunks.length > 0) {
          confidence += Math.min(codebaseResult.chunks.length * 0.03, 0.1);
        }
        if (graphContext && graphContext.neighbors.length > 0) {
          confidence += Math.min(graphContext.neighbors.length * 0.02, 0.1);
        }
        confidence = Math.min(confidence, 0.95);

        // Extract [Source N] citations from the LLM response
        let extractedCitations = extractResponseCitations(fullResponse, contextDocs);

        // ── ACE Self-Evaluation: assess response quality, retry once if low ──
        // Wrap in a 15s wallclock timeout to prevent GPU queue stalls
        let aceEvaluation: {
          quality: number;
          completeness: number;
          accuracy: number;
          suggestions: string[];
          shouldRetry: boolean;
          evalMs: number;
        } | null = null;
        if (ACE_SELF_EVAL_ENABLED && fullResponse.length > 50) {
          try {
            send({ id, role: 'assistant', content: fullResponse, status: 'evaluating' });

            const evalTimeout = new Promise<null>((resolve) =>
              setTimeout(() => resolve(null), 15000)
            );
            aceEvaluation = await Promise.race([
              evaluateResponse({
                query: message,
                response: fullResponse,
                context: {
                  userProfile: null,
                  caseContext,
                  glossaryMatches,
                  ragChunks: contextDocs.map((d) => ({
                    id: d.documentId,
                    kind: 'legal_doc' as const,
                    source: 'qdrant' as const,
                    content: d.content,
                    score: d.similarity,
                    tags: [],
                    sourceId: d.sourceId ?? d.documentId,
                  })),
                  kagNeighbors:
                    graphContext?.neighbors.map((n) => ({
                      nodeId: n.nodeId,
                      title: n.title,
                      relationship: 'related',
                    })) ?? [],
                  chatHistory: conversationHistory.map((h) => ({
                    role: h.role as 'user' | 'assistant' | 'system',
                    content: h.content,
                  })),
                  entities: { statutes: [], cases: [], persons: [], organizations: [], dates: [] },
                  practiceTemplate: null,
                  queryTags: [],
                  webSearchContext: null,
                  persona: 'formal',
                  evidenceMetadata: null,
                  evidenceConnections: null,
                  userAnalyticsContext: null,
                  codebaseContext: null,
                  kbChunks: [],
                  caseChunks: [],
                  docChunks: [],
                  policyDecision: null,
                },
                backend: inferenceBackend.value,
              }),
              evalTimeout,
            ]);

            if (!aceEvaluation) {
              console.warn('[ACE Self-Eval] Timed out after 15s — skipping');
            } else {
              console.log(
                `[ACE Self-Eval] quality=${aceEvaluation.quality.toFixed(2)} completeness=${aceEvaluation.completeness.toFixed(2)} accuracy=${aceEvaluation.accuracy.toFixed(2)} evalMs=${aceEvaluation.evalMs}ms`
              );
            }

            // If quality is low, generate correction prompt and retry once
            if (aceEvaluation?.shouldRetry && aceEvaluation.quality < 0.6) {
              const correctionPrompt = generateCorrectionPrompt(
                aceEvaluation,
                message,
                fullResponse
              );
              if (correctionPrompt) {
                console.log(
                  `[ACE Self-Eval] Retrying with correction (quality was ${aceEvaluation.quality.toFixed(2)})`
                );
                send({ id, role: 'assistant', content: fullResponse, status: 'improving' });

                // Build retry prompt with correction context
                const retryFlatPrompt = [
                  `<|system|>\n${systemPrompt}`,
                  ...conversationHistory.map(
                    (m: { role: string; content: string }) => `<|${m.role}|>\n${m.content}`
                  ),
                  `<|user|>\n${augmentedMessage}`,
                  `<|assistant|>\n${fullResponse}`,
                  `<|user|>\n${correctionPrompt}`,
                  '<|assistant|>',
                ].join('\n');

                let improvedResponse = '';
                let retryStreamed = false;

                // Use the same backend cascade for retry: TRT-LLM → Triton → llama-server.
                const retryBackend = inferenceBackend.value;
                if (retryBackend === 'tensorrt' || retryBackend === 'triton') {
                  try {
                    const retryStream =
                      retryBackend === 'tensorrt'
                        ? streamTrtLLM({ prompt: retryFlatPrompt, temperature: 0.7 })
                        : streamTritonLLM({ prompt: retryFlatPrompt, temperature: 0.7 });
                    for await (const chunk of retryStream) {
                      if (chunk.done) break;
                      if (chunk.content) {
                        improvedResponse += chunk.content;
                        send({
                          id,
                          role: 'assistant',
                          content: improvedResponse,
                          status: 'streaming',
                        });
                      }
                    }
                    retryStreamed = true;
                  } catch {
                    // Fall through to the llama-server retry.
                  }
                }

                if (!retryStreamed) {
                  try {
                    const { LLAMA_SERVER_BASE_URL, LOCAL_VLM_MODEL } = await import(
                      '$lib/server/ai/local-llama-provider.js'
                    );
                    const retryRes = await fetch(`${LLAMA_SERVER_BASE_URL}/chat/completions`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        model: LOCAL_VLM_MODEL,
                        messages: [
                          { role: 'system', content: systemPrompt },
                          ...conversationHistory,
                          { role: 'user', content: augmentedMessage },
                          { role: 'assistant', content: fullResponse },
                          { role: 'user', content: correctionPrompt },
                        ],
                        stream: true,
                        temperature: 0.7,
                        max_tokens: 2048,
                      }),
                    });

                    if (retryRes.ok && retryRes.body) {
                      const retryReader = retryRes.body.getReader();
                      const retryDecoder = new TextDecoder();
                      while (true) {
                        const { done: retryDone, value: retryValue } = await retryReader.read();
                        if (retryDone) break;
                        const retryText = retryDecoder.decode(retryValue, { stream: true });
                        for (const retryLine of retryText.split('\n').filter((l) => l.startsWith('data: '))) {
                          const payload = retryLine.slice(6).trim();
                          if (payload === '[DONE]') break;
                          try {
                            const retryParsed = JSON.parse(payload);
                            const retryDelta = retryParsed.choices?.[0]?.delta;
                            const retryChunk = retryDelta?.content ?? '';
                            if (retryChunk) {
                              improvedResponse += retryChunk;
                              send({
                                id,
                                role: 'assistant',
                                content: improvedResponse,
                                status: 'streaming',
                              });
                            }
                          } catch {
                            /* skip malformed */
                          }
                        }
                      }
                      retryStreamed = true;
                    }
                  } catch (retryErr) {
                    console.warn(
                      '[SSE chat] llama-server retry streaming failed:',
                      (retryErr as Error)?.message ?? retryErr
                    );
                  }
                }

                if (improvedResponse.length > 50) {
                  fullResponse = improvedResponse;
                  extractedCitations = extractResponseCitations(fullResponse, contextDocs);
                  console.log(
                    `[ACE Self-Eval] Improved response accepted (${improvedResponse.length} chars)`
                  );
                }
              }
            }

            // Adjust confidence based on ACE evaluation
            if (aceEvaluation && aceEvaluation.quality > 0.8)
              confidence = Math.min(confidence + 0.1, 0.95);
            else if (aceEvaluation && aceEvaluation.quality < 0.5)
              confidence = Math.max(confidence - 0.1, 0.2);
          } catch (aceErr) {
            console.warn(
              '[ACE Self-Eval] Evaluation failed:',
              aceErr instanceof Error ? aceErr.message : aceErr
            );
          }
        }

        // Persist assistant message with context metadata
        const assistantMetadata = JSON.stringify({
          confidence,
          confidenceFactors,
          policyDecision,
          contextUsed: {
            case: caseContext !== null,
            glossaryMatches: serializeGlossaryMatches(glossaryMatches),
            ragDocIds: contextUsed,
            ragScores: contextDocs.map((d) => ({
              id: d.documentId,
              score: d.similarity,
            })),
            codebaseChunks:
              codebaseResult?.chunks.map((c) => ({
                path: c.relativePath,
                symbol: c.symbol,
                score: c.score,
              })) ?? [],
            citations: extractedCitations,
          },
          conversationTurns: conversationHistory.length,
          model: model ?? 'LLM_MODEL_ID',
          glossaryMatches: serializeGlossaryMatches(glossaryMatches),
          ...(aceEvaluation
            ? {
                aceEvaluation: {
                  quality: aceEvaluation.quality,
                  completeness: aceEvaluation.completeness,
                  accuracy: aceEvaluation.accuracy,
                  evalMs: aceEvaluation.evalMs,
                },
              }
            : {}),
          ...(reformulated ? { correctiveRag: { reformulated: true, newQuery } } : {}),
          ...(toolResults.length > 0 ? { toolResults } : {}),
        });

        try {
          await db.insert(chatMessages).values({
            id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            chatId: conversationId,
            userId: actorId,
            role: 'assistant',
            content: fullResponse,
            metadata: assistantMetadata,
            ...(caseUuidForDb ? { caseId: caseUuidForDb } : {}),
          });
        } catch (dbErr) {
          console.warn(
            '[SSE Chat] Failed to persist assistant message:',
            dbErr instanceof Error ? dbErr.message : dbErr
          );
        }

        // Log to CouchDB inference_log with response + self-eval for QLoRA distillation
        if (fullResponse) {
          logInference({
            type: 'llm',
            model:
              model ?? inferenceBackend.value,
            ...(inferenceBackend.value === 'cache' || inferenceBackend.value === 'unavailable'
              ? {}
              : { backend: inferenceBackend.value }),
            latencyMs: Math.round(performance.now() - llmStreamStart),
            tokenCount: tokenSeq,
            cacheHit: false,
            queryHash: computeQueryHash(message),
            metadata: {
              query: message,
              response: fullResponse.slice(0, 20_000),
              self_eval_score: aceEvaluation?.quality ?? null,
              ace_completeness: aceEvaluation?.completeness ?? null,
              ace_accuracy: aceEvaluation?.accuracy ?? null,
              policyDecision,
              ragHits: contextDocs.length,
              codebaseHits: codebaseResult?.chunks.length ?? 0,
              kagNeighbors: graphContext?.neighbors.length ?? 0,
            },
          });
        }

        // Publish assistant response to chat.context queue (non-blocking)
        import('$lib/server/queue/dispatch-inline.js')
          .then(({ dispatchOrExecuteInline }) => {
            dispatchOrExecuteInline('chat.context', {
              sessionId: conversationId,
              message: fullResponse.slice(0, 5000),
              role: 'assistant',
              metadata: { model: model ?? 'LLM_MODEL_ID', confidence },
            });
          })
          .catch((err) => {
            console.warn(
              '[SSE chat] Chat context dispatch failed:',
              (err as Error)?.message ?? err
            );
          });

        // Store response in LLM cache for future lookups (non-blocking)
        try {
          const queryEmbedding = await embedSemanticQuery(message);
          if (queryEmbedding) {
            storeCachedResponse({
              query: message,
              queryEmbedding,
              context: systemPrompt,
              response: fullResponse,
              model: model ?? 'LLM_MODEL_ID',
              confidence,
            }).catch((err) => console.warn('[SSE Chat] L2 Qdrant cache storage failed:', err));

            import('$lib/server/cache/redis-exact-match.js')
              .then(({ generateCacheKey, setExactMatchCache }) => {
                const exactCacheKey = generateCacheKey({
                  model: model ?? 'LLM_MODEL_ID',
                  messages: [
                    { role: 'system', content: systemPrompt },
                    ...conversationHistory,
                    { role: 'user', content: message },
                  ],
                  temperature: 0.7,
                  maxTokens: 2048,
                });
                setExactMatchCache(exactCacheKey, {
                  content: fullResponse,
                  model: model ?? 'LLM_MODEL_ID',
                  backend: inferenceBackend.value,
                }).catch((err) => console.warn('[SSE Chat] L1 Redis cache storage failed:', err));
              })
              .catch(() => {
                /* L1 cache unavailable */
              });
          }
        } catch (cacheErr) {
          console.warn(
            '[SSE Chat] Response caching failed:',
            cacheErr instanceof Error ? cacheErr.message : cacheErr
          );
        }

        // Versioned synthesis cache persist (case-scoped, separate from LLM cache)
        if (synthCaseId && fullResponse) {
          const sKey = synthesisKey.forQuery(
            synthCaseId,
            message,
            model ?? 'LLM_MODEL_ID',
            'v1',
            synthCaseVersion
          );
          setCache(
            sKey,
            { response: fullResponse, confidence, model: model ?? 'LLM_MODEL_ID' },
            TTL.SYNTHESIS * 1000
          ).catch((err) => {
            console.warn(
              '[SSE chat] synthesis cache persist failed:',
              (err as Error)?.message ?? err
            );
          });
        }

        // Resolve active hyperedge hash for RL feedback attribution.
        // Reuses the embedding already cached from the RAG retrieval step — no extra Ollama call.
        let topHyperedgeHash: string | undefined;
        try {
          const queryEmbedding = await embedSemanticQuery(message);
          if (queryEmbedding) {
            const { selectAdaptiveMemory } = await import('$lib/server/graph/hypergraph-4d.js');
            const modules = await selectAdaptiveMemory(queryEmbedding, 1).catch(() => []);
            topHyperedgeHash = modules[0]?.hyperedgeHash;
          }
        } catch {
          /* non-fatal — feedback still fires without hash */
        }

        send({
          id,
          role: 'assistant',
          content: fullResponse,
          status: 'done',
          confidence,
          confidenceFactors,
          contextUsed,
          citations: extractedCitations,
          glossaryMatches: serializeGlossaryMatches(glossaryMatches),
          conversationTurns: conversationHistory.length,
          policyDecision,
          ...(topHyperedgeHash ? { hyperedgeHash: topHyperedgeHash } : {}),
          ...(aceEvaluation
            ? {
                aceEval: {
                  quality: aceEvaluation.quality,
                  completeness: aceEvaluation.completeness,
                  accuracy: aceEvaluation.accuracy,
                },
              }
            : {}),
          ...(reformulated ? { correctiveRag: { reformulated: true, newQuery } } : {}),
          ...(toolResults.length > 0 ? { toolResults } : {}),
        });
      } catch (error) {
        console.error(
          '[SSE Chat] Generation error:',
          error instanceof Error ? error.message : String(error),
          error instanceof Error ? error.stack : ''
        );
        send({
          id,
          role: 'assistant',
          content: fullResponse || 'Sorry, I encountered an error processing your request.',
          status: 'error',
        });
      }

      shared.cleanup();
      controller.close();
    },

    cancel() {
      shared.cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
};
